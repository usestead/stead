import { describe, expect, it, vi } from 'vitest';

import { parseCredentialKeys } from '../credential-keys';
import {
  McpClientRegistrations,
  McpRegistrationBusyError,
} from './mcp-client-registrations';
import {
  CredentialDecryptError,
  openMcpClient,
  sealPayload,
  type McpClientSecret,
  type PayloadBinding,
} from './credential-cipher';
import type {
  ClientRowOperations,
  StoredCredentialRepository,
  StoredCredentialRow,
} from './stored-credential.repository';

const ring = parseCredentialKeys([Buffer.alloc(32, 1).toString('base64')]);
const otherRing = parseCredentialKeys([Buffer.alloc(32, 2).toString('base64')]);

const ISSUER = 'https://auth.example.test/realm';
const ISSUER_SPELLING = 'https://auth.example.test/realm/';

const client: McpClientSecret = {
  clientId: 'client-a',
  clientSecret: 'secret-a',
  redirectUri: 'https://stead.example.test/oauth/mcp/callback',
  tokenEndpointAuthMethod: 'client_secret_basic',
};

const binding: PayloadBinding = {
  id: 'row-1',
  ownerUserId: null,
  name: null,
  service: 'mcp',
  kind: 'oauth_client',
  resource: null,
  issuer: ISSUER,
};

function sealedRow(
  overrides: Partial<StoredCredentialRow> = {},
  withRing = ring,
): StoredCredentialRow {
  return {
    id: 'row-1',
    ownerUserId: null,
    name: null,
    service: 'mcp',
    kind: 'oauth_client',
    status: 'active',
    version: 7,
    ...sealPayload(withRing, binding, client),
    expiresAt: null,
    accountLabel: null,
    resource: null,
    issuer: ISSUER,
    grantGeneration: null,
    refreshOwner: null,
    refreshLeaseUntil: null,
    exchangeVersion: null,
    exchangeStartedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

function asRepository<D>(double: D): never {
  // SAFETY: the double implements the repository methods the registrations call.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}

function setup(options: { readonly row?: StoredCredentialRow } = {}) {
  const operations = {
    find: vi.fn<ClientRowOperations['find']>(() =>
      Promise.resolve(options.row),
    ),
    replace: vi.fn<ClientRowOperations['replace']>((input) =>
      Promise.resolve(sealedRow({ id: input.id, version: 1 })),
    ),
  };

  const repository = {
    findClientByIssuer: vi.fn<StoredCredentialRepository['findClientByIssuer']>(
      () => Promise.resolve(options.row),
    ),
    withClientIssuerLock: vi.fn(
      <T>(
        _input: { issuer: string; lockTimeoutMs: number },
        work: (operations: ClientRowOperations) => Promise<T>,
      ) => work(operations),
    ),
    deleteById: vi.fn<StoredCredentialRepository['deleteById']>(() =>
      Promise.resolve(true),
    ),
  };

  const registrations = new McpClientRegistrations(
    asRepository(repository),
    ring,
  );

  return { registrations, repository, operations };
}

describe('McpClientRegistrations', () => {
  describe('find', () => {
    it('looks the registration up by the exact issuer string', async () => {
      const { registrations, repository } = setup();

      await registrations.find(ISSUER_SPELLING);

      expect(repository.findClientByIssuer).toHaveBeenCalledExactlyOnceWith(
        ISSUER_SPELLING,
      );
    });

    it('returns undefined when no row exists', async () => {
      const { registrations } = setup();

      await expect(registrations.find(ISSUER)).resolves.toBeUndefined();
    });

    it('opens the row and adds its id and version', async () => {
      const { registrations } = setup({ row: sealedRow() });

      await expect(registrations.find(ISSUER)).resolves.toEqual({
        ...client,
        id: 'row-1',
        version: 7,
      });
    });

    it('treats a row this process cannot decrypt as no registration', async () => {
      const { registrations } = setup({ row: sealedRow({}, otherRing) });

      await expect(registrations.find(ISSUER)).resolves.toBeUndefined();
    });

    it('treats a row bound to another issuer as no registration', async () => {
      const { registrations } = setup({
        row: sealedRow({ issuer: 'https://elsewhere.example.test' }),
      });

      await expect(registrations.find(ISSUER)).resolves.toBeUndefined();
    });
  });

  describe('withLock', () => {
    it('locks the exact issuer with the given timeout and returns the work result', async () => {
      const { registrations, repository } = setup();

      const result = await registrations.withLock(
        { issuer: ISSUER_SPELLING, lockTimeoutMs: 1234 },
        () => Promise.resolve('done'),
      );

      expect(result).toBe('done');

      expect(repository.withClientIssuerLock).toHaveBeenCalledOnce();

      expect(repository.withClientIssuerLock.mock.calls[0]?.[0]).toEqual({
        issuer: ISSUER_SPELLING,
        lockTimeoutMs: 1234,
      });
    });

    it('shows no current registration when the locked read finds none', async () => {
      const { registrations } = setup();

      const current = await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => Promise.resolve(locked.current),
      );

      expect(current).toBeUndefined();
    });

    it('shows the row the locked read finds as the current registration', async () => {
      const { registrations } = setup({ row: sealedRow() });

      const current = await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => Promise.resolve(locked.current),
      );

      expect(current).toEqual({ ...client, id: 'row-1', version: 7 });
    });

    it('shows an undecryptable row as no current registration', async () => {
      const { registrations } = setup({ row: sealedRow({}, otherRing) });

      const current = await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => Promise.resolve(locked.current),
      );

      expect(current).toBeUndefined();
    });

    it('replaces the registration with a payload sealed to the issuer row binding', async () => {
      const { registrations, operations } = setup();

      const stored = await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace(client),
      );

      expect(operations.replace).toHaveBeenCalledOnce();

      const [input] = operations.replace.mock.calls[0] ?? [];

      expect(input?.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      );

      expect(input?.keyId).toBe(ring.primary?.id);

      const sealed = {
        keyId: input?.keyId ?? '',
        payloadFormat: input?.payloadFormat ?? 0,
        payload: input?.payload ?? Buffer.alloc(0),
      };

      expect(
        openMcpClient(ring, { ...binding, id: input?.id ?? '' }, sealed),
      ).toEqual(client);

      expect(() =>
        openMcpClient(
          ring,
          { ...binding, id: input?.id ?? '', issuer: 'https://other.test' },
          sealed,
        ),
      ).toThrow(CredentialDecryptError);

      expect(stored).toEqual({ ...client, id: input?.id, version: 1 });
    });

    it('returns the stored id and version rather than the generated ones', async () => {
      const { registrations, operations } = setup();

      operations.replace.mockResolvedValueOnce(
        sealedRow({ id: 'stored-id', version: 9 }),
      );

      const stored = await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        (locked) => locked.replace(client),
      );

      expect(stored).toEqual({ ...client, id: 'stored-id', version: 9 });
    });

    it('generates a new id for each replacement', async () => {
      const { registrations, operations } = setup();

      await registrations.withLock(
        { issuer: ISSUER, lockTimeoutMs: 1000 },
        async (locked) => {
          await locked.replace(client);
          await locked.replace(client);
        },
      );

      const [first, second] = operations.replace.mock.calls.map(
        ([input]) => input.id,
      );

      expect(first).not.toBe(second);
    });

    describe('lock failures', () => {
      it.each([
        ['on the error', { code: '55P03' }],
        ['on its cause', { cause: { code: '55P03' } }],
      ])('fails a waiter with a busy error for 55P03 %s', async (_, error) => {
        const { registrations, repository } = setup();

        repository.withClientIssuerLock.mockRejectedValueOnce(error);

        const failure = await registrations
          .withLock({ issuer: ISSUER, lockTimeoutMs: 10 }, () =>
            Promise.resolve(),
          )
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(McpRegistrationBusyError);

        expect(failure).toMatchObject({
          name: 'McpRegistrationBusyError',
          message:
            'another MCP client registration for this issuer is in progress',
        });
      });

      it('rethrows any other database error unchanged', async () => {
        const { registrations, repository } = setup();
        const error = { code: '40001' };

        repository.withClientIssuerLock.mockRejectedValueOnce(error);

        await expect(
          registrations.withLock({ issuer: ISSUER, lockTimeoutMs: 10 }, () =>
            Promise.resolve(),
          ),
        ).rejects.toBe(error);
      });

      it('rethrows an error without a code unchanged', async () => {
        const { registrations } = setup();
        const error = new Error('work failed');

        await expect(
          registrations.withLock({ issuer: ISSUER, lockTimeoutMs: 10 }, () =>
            Promise.reject(error),
          ),
        ).rejects.toBe(error);
      });
    });
  });

  describe('delete', () => {
    it('deletes exactly the id and version it was given', async () => {
      const { registrations, repository } = setup();

      await expect(
        registrations.delete({ id: 'row-1', version: 7 }),
      ).resolves.toBe(true);

      expect(repository.deleteById).toHaveBeenCalledExactlyOnceWith({
        id: 'row-1',
        expectedVersion: 7,
      });
    });

    it('reports a registration that changed meanwhile as not deleted', async () => {
      const { registrations, repository } = setup();

      repository.deleteById.mockResolvedValueOnce(false);

      await expect(
        registrations.delete({ id: 'row-1', version: 6 }),
      ).resolves.toBe(false);
    });
  });
});

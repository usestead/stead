import { randomUUID } from 'node:crypto';

import { OAuthError } from '@modelcontextprotocol/client';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { Response } from 'undici';
import { isString } from '@workspace/runtime-safety';
import { z } from 'zod';

import { parseCredentialKeys } from '../../credential-store/credential-keys';
import { McpClientRegistrations } from '../../credential-store/mcp-client-registrations';
import { StoredCredentialRepository } from '../../credential-store/storage/stored-credential.repository';
import type { McpFetchFunction } from '../egress/mcp-fetch';
import { McpClientRegistry } from './client-registry';

const ring = parseCredentialKeys([Buffer.alloc(32, 9).toString('base64')]);
const ISSUER = 'https://auth.registry.test';
const ORIGIN = 'https://stead.registry.test';

const RESOLVE = () =>
  Promise.resolve([{ address: '93.184.216.34', family: 4 as const }]);

describe('MCP client registry on the database', () => {
  let sql: ReturnType<typeof postgres>;
  let repository: StoredCredentialRepository;
  let store: McpClientRegistrations;

  function registry(
    webOrigin = ORIGIN,
    clients: ConstructorParameters<
      typeof McpClientRegistry
    >[0]['settings']['clients'] = [],
  ) {
    return new McpClientRegistry({
      store,
      settings: { clients, clientMetadataDocument: true },
      webOrigin,
      resolve: RESOLVE,
    });
  }

  function endpoint(delayMs = 0) {
    const redirects: Array<string> = [];
    let count = 0;

    const send: McpFetchFunction = async (_url, init) => {
      count += 1;

      const body = z
        .object({ redirect_uris: z.array(z.string()) })
        .parse(JSON.parse(isString(init?.body) ? init.body : ''));

      redirects.push(...body.redirect_uris);
      await new Promise((resolve) => setTimeout(resolve, delayMs));

      return new Response(
        JSON.stringify({
          client_id: `client-${count}`,
          redirect_uris: body.redirect_uris,
        }),
        { status: 201 },
      );
    };

    return { send, calls: () => count, redirects };
  }

  const metadata = {
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/authorize`,
    token_endpoint: `${ISSUER}/token`,
    registration_endpoint: `${ISSUER}/register`,
    response_types_supported: ['code'],
  };

  async function asSystem<T>(
    work: (tx: postgres.TransactionSql) => Promise<T>,
  ) {
    return sql.begin(async (tx) => {
      await tx`select set_config('app.credential_system', '1', true)`;

      return work(tx);
    });
  }

  async function insertGrant(): Promise<string> {
    const id = randomUUID();

    await asSystem(
      (tx) => tx`
        insert into stored_credentials
          (id, service, kind, key_id, payload_format, payload, resource, issuer, grant_generation)
        values (${id}, 'mcp', 'oauth', 'k', 1, ${Buffer.from('grant-bytes')},
          'https://r.registry.test/mcp', ${`${ISSUER}/`}, 1)`,
    );

    return id;
  }

  async function snapshot(id: string) {
    const [row] = await asSystem(
      (tx) => tx<
        Array<{ version: string; payload: Buffer; grant_generation: number }>
      >`
        select version, payload, grant_generation from stored_credentials where id = ${id}`,
    );

    return row;
  }

  beforeAll(() => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 6,
    });
    repository = new StoredCredentialRepository(drizzle({ client: sql }));
    store = new McpClientRegistrations(repository, ring);
  });

  afterEach(async () => {
    await asSystem(
      (tx) => tx`delete from stored_credentials where service = 'mcp'`,
    );
  });

  afterAll(async () => {
    await sql.end();
  });

  it('Two owners start at a new issuer: one registration request, one client id', async () => {
    const { send, calls } = endpoint(150);
    const request = { issuer: ISSUER, metadata, fetch: send };

    const [first, second] = await Promise.all([
      registry().resolveClient(request),
      registry().resolveClient(request),
    ]);

    expect(calls()).toBe(1);
    expect(second.clientId).toBe(first.clientId);

    const [{ count }] = await asSystem(
      (tx) =>
        tx<
          Array<{ count: string }>
        >`select count(*) from stored_credentials where service = 'mcp'`,
    );

    expect(count).toBe('1');
  });

  it('A new client source changes no grant, and a replaced registration writes no grant', async () => {
    const grantId = await insertGrant();
    const before = await snapshot(grantId);
    const { send } = endpoint();
    const request = { issuer: ISSUER, metadata, fetch: send };

    const stored = await registry().resolveClient(request);
    expect(stored.source).toBe('registered');

    // The operator adds a configured client: new logins use it, no row changes.
    const configured = await registry(ORIGIN, [
      {
        issuer: ISSUER,
        clientId: 'configured',
        tokenEndpointAuthMethod: 'none',
      },
    ]).resolveClient(request);

    expect(configured.source).toBe('configured');

    // The web origin changes: the registration is replaced, the grant is not touched.
    const replaced = await registry('https://new.registry.test').resolveClient(
      request,
    );

    expect(replaced.clientId).not.toBe(stored.clientId);
    expect(replaced.redirectUri).toMatch(
      /^https:\/\/new\.registry\.test\/oauth\/mcp\/callback\/[\w-]{43}$/u,
    );
    expect(await snapshot(grantId)).toStrictEqual(before);

    const [{ count }] = await asSystem(
      (tx) =>
        tx<
          Array<{ count: string }>
        >`select count(*) from stored_credentials where kind = 'oauth_client'`,
    );

    expect(count).toBe('1');
  });

  it('A code exchange that returns invalid_client deletes the stored registration only', async () => {
    const grantId = await insertGrant();
    const before = await snapshot(grantId);
    const { send } = endpoint();

    const client = await registry().resolveClient({
      issuer: ISSUER,
      metadata,
      fetch: send,
    });

    const reason = await registry().rejectExchange(
      client,
      new OAuthError('invalid_client', 'rejected'),
    );

    expect(reason).toBe('invalid_client');
    expect(await store.find(ISSUER)).toBeUndefined();
    expect(await snapshot(grantId)).toStrictEqual(before);
  });

  it('keeps the registration when the exchange fails for another reason', async () => {
    const { send } = endpoint();

    const client = await registry().resolveClient({
      issuer: ISSUER,
      metadata,
      fetch: send,
    });

    await registry().rejectExchange(
      client,
      new OAuthError('invalid_grant', 'x'),
    );

    expect(await store.find(ISSUER)).toMatchObject({
      clientId: client.clientId,
    });
  });

  it('A late rejection keeps a newer registration', async () => {
    const { send } = endpoint();
    const request = { issuer: ISSUER, metadata, fetch: send };
    const rejected = new OAuthError('invalid_client', 'rejected');

    // Two logins start with the registration C1.
    const first = await registry().resolveClient(request);
    const second = await registry().resolveClient(request);

    expect(second.registration).toStrictEqual(first.registration);

    // The first exchange is rejected, and a new login registers C2.
    await registry().rejectExchange(first, rejected);
    const replacement = await registry().resolveClient(request);

    expect(replacement.clientId).not.toBe(first.clientId);

    // The second exchange of C1 is rejected late: C2 and its row stay.
    await registry().rejectExchange(second, rejected);

    expect(await store.find(ISSUER)).toMatchObject({
      clientId: replacement.clientId,
      redirectUri: replacement.redirectUri,
    });
  });
});

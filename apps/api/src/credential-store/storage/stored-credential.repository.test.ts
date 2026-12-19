import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { storedCredentials } from '../../db/schema';
import {
  StoredCredentialRepository,
  type ClientRowOperations,
  type StoredCredentialRow,
} from './stored-credential.repository';

const dialect = new PgDialect();

type Rendered = { sql: string; params: Array<unknown> };

function render(fragment: SQL): Rendered {
  const { sql, params } = dialect.sqlToQuery(fragment);

  return { sql, params };
}

const ISSUER = 'https://auth.example.test/realm';

const CLIENT_WHERE = {
  sql: '(("stored_credentials"."service" = $1) and ("stored_credentials"."kind" = $2) and ("stored_credentials"."issuer" = $3))',
  params: ['mcp', 'oauth_client', ISSUER],
};

function row(
  overrides: Partial<StoredCredentialRow> = {},
): StoredCredentialRow {
  return {
    id: 'row-1',
    ownerUserId: null,
    name: null,
    service: 'mcp',
    kind: 'oauth_client',
    status: 'active',
    version: 1,
    keyId: 'key',
    payloadFormat: 1,
    payload: Buffer.alloc(0),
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

type Results = {
  readonly selected?: ReadonlyArray<StoredCredentialRow>;
  readonly inserted?: ReadonlyArray<StoredCredentialRow>;
};

type Table = typeof storedCredentials;

type Insert = Table['$inferInsert'];

/** Records what the repository sends to its transaction, in order. */
function setup(results: Results = {}) {
  const log: Array<string> = [];
  const executed: Array<Rendered> = [];
  const wheres: Array<Rendered> = [];
  const limits: Array<number> = [];
  const inserted: Array<Insert> = [];
  let transactions = 0;

  const selected = results.selected ?? [];

  // Awaiting a select with no limit resolves to every selected row.
  function selection() {
    return Object.assign(Promise.resolve(selected), {
      where: (condition: SQL | undefined) => {
        if (condition !== undefined) wheres.push(render(condition));

        return selection();
      },
      limit: (count: number) => {
        limits.push(count);

        return Promise.resolve(selected.slice(0, count));
      },
    });
  }

  const tx = {
    execute: (fragment: SQL) => {
      log.push('execute');
      executed.push(render(fragment));

      return Promise.resolve([]);
    },
    select: () => ({ from: () => selection() }),
    delete: (table: Table) => ({
      where: (condition: SQL | undefined) => {
        log.push(table === storedCredentials ? 'delete' : 'delete:other');

        if (condition !== undefined) wheres.push(render(condition));

        return Promise.resolve();
      },
    }),
    insert: (table: Table) => ({
      values: (values: Insert) => {
        log.push(table === storedCredentials ? 'insert' : 'insert:other');
        inserted.push(values);

        return { returning: () => Promise.resolve(results.inserted ?? []) };
      },
    }),
  };

  const db = {
    transaction: <T>(work: (inner: typeof tx) => Promise<T>) => {
      transactions += 1;

      return work(tx);
    },
  };

  const repository = new StoredCredentialRepository(asDatabase(db));

  return {
    repository,
    log,
    executed,
    wheres,
    limits,
    inserted,
    transactions: () => transactions,
  };
}

function asDatabase<D>(double: D): never {
  // SAFETY: the double implements the database members the repository calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}

const SYSTEM_MARKER = {
  sql: "select set_config('app.credential_system', '1', true)",
  params: [],
};

describe('StoredCredentialRepository MCP client rows', () => {
  describe('findClientByIssuer', () => {
    it('selects the one oauth_client row of the issuer in the system context', async () => {
      const found = row();

      const { repository, executed, wheres, limits, transactions } = setup({
        selected: [found],
      });

      await expect(repository.findClientByIssuer(ISSUER)).resolves.toBe(found);

      expect(transactions()).toBe(1);
      expect(executed).toEqual([SYSTEM_MARKER]);
      expect(wheres).toEqual([CLIENT_WHERE]);
      expect(limits).toEqual([1]);
    });

    it('returns undefined when there is none', async () => {
      const { repository } = setup();

      await expect(
        repository.findClientByIssuer(ISSUER),
      ).resolves.toBeUndefined();
    });
  });

  describe('listInstallation', () => {
    it('lists every row except those of the mcp service', async () => {
      const rows = [row({ service: 'static', kind: 'api_key', name: 'a' })];
      const { repository, executed, wheres } = setup({ selected: rows });

      await expect(repository.listInstallation()).resolves.toEqual(rows);

      expect(executed).toEqual([SYSTEM_MARKER]);

      expect(wheres).toEqual([
        { sql: '"stored_credentials"."service" <> $1', params: ['mcp'] },
      ]);
    });
  });

  describe('listAllInstallationRows', () => {
    it('lists every row, MCP rows included, without a filter', async () => {
      const rows = [row(), row({ id: 'row-2', service: 'static' })];
      const { repository, executed, wheres } = setup({ selected: rows });

      await expect(repository.listAllInstallationRows()).resolves.toEqual(rows);

      expect(executed).toEqual([SYSTEM_MARKER]);
      expect(wheres).toEqual([]);
    });
  });

  describe('withClientIssuerLock', () => {
    it('takes the lock timeout and the advisory lock of the issuer before the work', async () => {
      const { repository, executed, log, transactions } = setup();
      let entered = false;

      const result = await repository.withClientIssuerLock(
        { issuer: ISSUER, lockTimeoutMs: 1500 },
        () => {
          entered = true;

          return Promise.resolve('work result');
        },
      );

      expect(result).toBe('work result');
      expect(entered).toBe(true);
      expect(transactions()).toBe(1);
      expect(log).toEqual(['execute', 'execute', 'execute']);

      expect(executed).toEqual([
        SYSTEM_MARKER,
        {
          sql: "select set_config('lock_timeout', $1, true)",
          params: ['1500ms'],
        },
        {
          sql: 'select pg_advisory_xact_lock(hashtextextended($1::text, 0))',
          params: [ISSUER],
        },
      ]);
    });

    it('does not run the work when taking the lock fails', async () => {
      let entered = false;

      const failing = new StoredCredentialRepository(
        asDatabase({
          transaction: <T>(
            work: (tx: { execute: () => Promise<never> }) => T,
          ) =>
            work({ execute: () => Promise.reject(new Error('lock timeout')) }),
        }),
      );

      await expect(
        failing.withClientIssuerLock(
          { issuer: ISSUER, lockTimeoutMs: 1 },
          () => {
            entered = true;

            return Promise.resolve();
          },
        ),
      ).rejects.toThrow('lock timeout');

      expect(entered).toBe(false);
    });

    describe('operations', () => {
      async function withOperations<T>(
        results: Parameters<typeof setup>[0],
        use: (operations: ClientRowOperations) => Promise<T>,
      ) {
        const fixture = setup(results);

        const value = await fixture.repository.withClientIssuerLock(
          { issuer: ISSUER, lockTimeoutMs: 1000 },
          use,
        );

        return { ...fixture, value };
      }

      it('find reads the one client row of the issuer', async () => {
        const found = row();

        const { value, wheres, limits } = await withOperations(
          { selected: [found] },
          (operations) => operations.find(),
        );

        expect(value).toBe(found);
        expect(wheres).toEqual([CLIENT_WHERE]);
        expect(limits).toEqual([1]);
      });

      it('find returns undefined when the issuer has no row', async () => {
        const { value } = await withOperations({}, (operations) =>
          operations.find(),
        );

        expect(value).toBeUndefined();
      });

      it('replace deletes the issuer client row, then inserts the sealed one', async () => {
        const stored = row({ id: 'new-id' });
        const payload = Buffer.from('sealed');

        const { value, log, wheres, inserted } = await withOperations(
          { inserted: [stored] },
          (operations) =>
            operations.replace({
              id: 'new-id',
              keyId: 'key-1',
              payloadFormat: 1,
              payload,
            }),
        );

        expect(value).toBe(stored);
        expect(log.slice(3)).toEqual(['delete', 'insert']);
        expect(wheres).toEqual([CLIENT_WHERE]);

        expect(inserted).toEqual([
          {
            id: 'new-id',
            ownerUserId: null,
            name: null,
            service: 'mcp',
            kind: 'oauth_client',
            issuer: ISSUER,
            keyId: 'key-1',
            payloadFormat: 1,
            payload,
          },
        ]);
      });

      it('replace fails when the insert returns no row', async () => {
        await expect(
          withOperations({ inserted: [] }, (operations) =>
            operations.replace({
              id: 'new-id',
              keyId: 'key-1',
              payloadFormat: 1,
              payload: Buffer.alloc(0),
            }),
          ),
        ).rejects.toThrow('MCP client registration insert returned no row');
      });
    });
  });
});

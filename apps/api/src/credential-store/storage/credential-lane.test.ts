import { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { ZodError } from 'zod';

import { inLane, purgeKeyIds } from './credential-lane';

const dialect = new PgDialect();

type Rendered = { sql: string; params: Array<unknown> };

const SYSTEM = {
  sql: "select set_config('app.credential_system', '1', true)",
  params: [],
};

const REKEY = {
  sql: "select set_config('app.credential_rekey', '1', true)",
  params: [],
};

const PURGE = {
  sql: "select set_config('app.credential_purge', '1', true)",
  params: [],
};

/** A database double that records each statement and what its transaction did. */
function setup(
  purgeRows: ReadonlyArray<{
    credential_kind: string;
    deleted_rows: string;
  }> = [],
) {
  const executed: Array<Rendered> = [];
  const outcomes: Array<'committed' | 'rolled back'> = [];

  const tx = {
    execute: (fragment: SQL) => {
      const rendered = dialect.sqlToQuery(fragment);
      executed.push({ sql: rendered.sql, params: rendered.params });

      return Promise.resolve(
        rendered.sql.includes('stead_purge_stored_credentials')
          ? purgeRows
          : [],
      );
    },
  };

  const db = {
    transaction: async <T>(work: (inner: typeof tx) => Promise<T>) => {
      try {
        const result = await work(tx);
        outcomes.push('committed');

        return result;
      } catch (error) {
        outcomes.push('rolled back');
        throw error;
      }
    },
  };

  return { db: asDatabase(db), executed, outcomes };
}

function asDatabase<D>(double: D): never {
  // SAFETY: the double implements the database members the lane calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}

describe('inLane', () => {
  it('sets only the system marker on the system lane', async () => {
    const test = setup();

    await expect(
      inLane(test.db, 'system', () => Promise.resolve('done')),
    ).resolves.toBe('done');
    expect(test.executed).toEqual([SYSTEM]);
  });

  it('adds the re-key marker on the rotation lane', async () => {
    const test = setup();

    await inLane(test.db, 'rotation', () => Promise.resolve());
    expect(test.executed).toEqual([SYSTEM, REKEY]);
  });

  it('sets only the identity of the owner on an owner lane', async () => {
    const test = setup();

    await inLane(test.db, { ownerUserId: 'owner-a' }, () => Promise.resolve());
    expect(test.executed).toEqual([
      {
        sql: "select set_config('app.current_user_id', $1, true)",
        params: ['owner-a'],
      },
    ]);
  });

  it('refuses an empty owner id before any statement', async () => {
    const test = setup();
    let ran = false;

    await expect(
      inLane(test.db, { ownerUserId: '  ' }, () => {
        ran = true;

        return Promise.resolve();
      }),
    ).rejects.toThrow('an owner lane needs an owner id');
    expect(test.executed).toEqual([]);
    expect(ran).toBe(false);
  });
});

describe('purgeKeyIds', () => {
  const rows = [
    { credential_kind: 'oauth', deleted_rows: '2' },
    { credential_kind: 'oauth_client', deleted_rows: '1' },
  ];

  it('sets the purge marker alone, passes the key ids, and commits with confirm', async () => {
    const test = setup(rows);

    await expect(
      purgeKeyIds(test.db, { missingKeyIds: ['k1', 'k2'], confirm: true }),
    ).resolves.toEqual({ oauth: 2, oauth_client: 1 });
    expect(test.executed).toEqual([
      PURGE,
      {
        sql: 'select credential_kind, deleted_rows from stead_purge_stored_credentials(array[$1, $2]::text[])',
        params: ['k1', 'k2'],
      },
    ]);
    expect(test.outcomes).toEqual(['committed']);
  });

  it('A dry run deletes nothing: it rolls back and still returns the counts', async () => {
    const test = setup(rows);

    await expect(
      purgeKeyIds(test.db, { missingKeyIds: ['k1'], confirm: false }),
    ).resolves.toEqual({ oauth: 2, oauth_client: 1 });
    expect(test.outcomes).toEqual(['rolled back']);
  });

  it('refuses a row it cannot read as a kind and a count', async () => {
    const test = setup([{ credential_kind: 'other', deleted_rows: '1' }]);

    await expect(
      purgeKeyIds(test.db, { missingKeyIds: ['k1'], confirm: true }),
    ).rejects.toThrow(ZodError);
    expect(test.outcomes).toEqual(['rolled back']);
  });
});

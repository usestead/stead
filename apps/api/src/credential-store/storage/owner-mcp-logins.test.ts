import { getTableName, SQL, type Table } from 'drizzle-orm';
import { PgDialect, type PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  mcpGrantBindings,
  mcpOAuthLogins,
  storedCredentials,
  type McpOAuthLoginRow,
} from '../../db/schema';
import {
  GRANT_ISSUER,
  GRANT_RESOURCE,
  grantRing,
  grantSecret,
} from '../../testing/mcp-grant-fixtures';
import { parseCredentialKeys } from '../credential-keys';
import {
  openLoginVerifier,
  sealLoginVerifier,
  sealPayload,
} from './credential-cipher';
import { canonicalGrantKey } from './mcp-grant-key';
import {
  OwnerMcpLogins,
  hashLoginState,
  type OwnerLoginFinish,
  type OwnerLoginStart,
} from './owner-mcp-logins';
import type { StoredCredentialRow } from './stored-credential.repository';

const dialect = new PgDialect();
const OWNER = 'owner-a';

type Rendered = { readonly sql: string; readonly params: Array<unknown> };

type UpdatedValues =
  | PgUpdateSetSource<typeof storedCredentials>
  | PgUpdateSetSource<typeof mcpOAuthLogins>;

type InsertedValues =
  | typeof mcpOAuthLogins.$inferInsert
  | typeof mcpGrantBindings.$inferInsert
  | typeof storedCredentials.$inferInsert;

type Statement = {
  readonly op: 'select' | 'delete' | 'insert' | 'update';
  readonly table: string;
  where?: Rendered;
  values?: InsertedValues;
  set?: UpdatedValues;
  locked?: boolean;
  returning?: ReadonlyArray<string>;
  onConflict?: boolean;
};

const render = (condition: SQL): Rendered => {
  const { sql, params } = dialect.sqlToQuery(condition);

  return { sql, params };
};

function grantRow(
  overrides: Partial<StoredCredentialRow> = {},
): StoredCredentialRow {
  const id = overrides.id ?? 'grant-1';
  const key = canonicalGrantKey(grantSecret());

  const sealed = sealPayload(
    grantRing,
    {
      id,
      ownerUserId: OWNER,
      name: null,
      service: 'mcp',
      kind: 'oauth',
      ...key,
    },
    grantSecret({ challengeScope: 'write' }),
  );

  return {
    id,
    ownerUserId: OWNER,
    name: null,
    service: 'mcp',
    kind: 'oauth',
    status: 'active',
    version: 1,
    ...sealed,
    expiresAt: null,
    accountLabel: null,
    ...key,
    grantGeneration: 3,
    refreshOwner: null,
    refreshLeaseUntil: null,
    exchangeVersion: null,
    exchangeStartedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

/**
 * A transaction double that records each statement and answers selects and
 * returning clauses from the queues given for each table.
 */
function setup(
  options: {
    selected?: Readonly<Record<string, ReadonlyArray<unknown>>>;
    returned?: Readonly<Record<string, ReadonlyArray<unknown>>>;
    failInsert?: Error;
  } = {},
) {
  const statements: Array<Statement> = [];
  const executed: Array<Rendered> = [];

  const answer = (table: string, from: 'selected' | 'returned') =>
    Promise.resolve(options[from]?.[table] ?? []);

  const filter = (statement: Statement, from: 'selected' | 'returned') => ({
    where: (condition: SQL) => {
      statement.where = render(condition);

      const result = answer(statement.table, from);

      const settled =
        statement.op === 'select'
          ? answer(statement.table, from)
          : Promise.resolve({ count: 0 });

      return Object.assign(settled, {
        returning: (columns?: Readonly<Record<string, { name: string }>>) => {
          statement.returning =
            columns === undefined ? ['*'] : Object.keys(columns);

          return answer(statement.table, 'returned');
        },
        limit: () =>
          Object.assign(result, {
            for: () => {
              statement.locked = true;

              return result;
            },
          }),
      });
    },
  });

  const record = (op: Statement['op'], table: Table) => {
    const statement: Statement = { op, table: getTableName(table) };

    statements.push(statement);

    return statement;
  };

  const tx = {
    execute: (fragment: SQL) => {
      executed.push(render(fragment));

      return Promise.resolve([]);
    },
    select: () => ({
      from: (table: Table) => filter(record('select', table), 'selected'),
    }),
    delete: (table: Table) => filter(record('delete', table), 'returned'),
    update: (table: Table) => ({
      set: (values: UpdatedValues) => {
        const statement = record('update', table);

        statement.set = values;

        return filter(statement, 'returned');
      },
    }),
    insert: (table: Table) => ({
      values: (values: InsertedValues) => {
        const statement = record('insert', table);

        statement.values = values;

        const done =
          options.failInsert !== undefined &&
          statement.table === 'stored_credentials'
            ? Promise.reject(options.failInsert)
            : Promise.resolve();

        return Object.assign(done, {
          onConflictDoNothing: () => {
            statement.onConflict = true;

            return Promise.resolve();
          },
        });
      },
    }),
  };

  const db = {
    transaction: <T>(work: (inner: typeof tx) => Promise<T>) => work(tx),
  };

  return {
    logins: new OwnerMcpLogins(asDatabase(db), grantRing),
    statements,
    executed,
  };
}

function asDatabase<D>(double: D): never {
  // SAFETY: the double implements the database members the store calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}

const IDENTITY = {
  sql: "select set_config('app.current_user_id', $1, true)",
  params: [OWNER],
};

const OWNER_GRANT_WHERE = {
  sql: '(("stored_credentials"."service" = $1) and ("stored_credentials"."kind" = $2) and ("stored_credentials"."owner_user_id" = $3) and ("stored_credentials"."resource" = $4) and ("stored_credentials"."issuer" = $5))',
  params: ['mcp', 'oauth', OWNER, GRANT_RESOURCE, GRANT_ISSUER],
};

function startInput(overrides: Partial<OwnerLoginStart> = {}): OwnerLoginStart {
  return {
    ownerUserId: OWNER,
    state: 'o.state-1',
    serverName: 'docs',
    resource: `${GRANT_RESOURCE}/`,
    issuer: GRANT_ISSUER,
    issuerMetadata: {
      issuer: GRANT_ISSUER,
      authorization_endpoint: `${GRANT_ISSUER}/authorize`,
      token_endpoint: `${GRANT_ISSUER}/token`,
      response_types_supported: ['code'],
    },
    client: {
      source: 'registered',
      clientId: 'client-1',
      redirectUri: 'https://stead.example/oauth/mcp/callback/x',
      tokenEndpointAuthMethod: 'client_secret_basic',
      registration: { id: 'reg-1', version: 4 },
    },
    codeVerifier: 'verifier-1',
    digest: { digest: 'digest-1', keyId: 'key-1' },
    target: { machine: 'devl', rootPath: '/srv/work' },
    chatId: 'chat-1',
    expiresAt: new Date('2030-01-01T00:00:00Z'),
    ...overrides,
  };
}

function loginRow(overrides: Partial<McpOAuthLoginRow> = {}): McpOAuthLoginRow {
  const id = overrides.id ?? 'login-1';

  const sealed = sealLoginVerifier(
    grantRing,
    { loginId: id, ownerUserId: OWNER },
    'verifier-1',
  );

  return {
    id,
    ownerUserId: OWNER,
    stateHash: hashLoginState('o.state-1'),
    serverName: 'docs',
    resource: GRANT_RESOURCE,
    resourceKey: GRANT_RESOURCE,
    issuer: GRANT_ISSUER,
    issuerMetadata: { issuer: GRANT_ISSUER },
    redirectUri: 'https://stead.example/oauth/mcp/callback',
    clientSource: 'document',
    clientId: 'client-1',
    tokenEndpointAuthMethod: 'none',
    registrationId: null,
    registrationVersion: null,
    verifierKeyId: sealed.keyId,
    verifier: sealed.payload,
    definitionDigest: 'digest-1',
    digestKeyId: 'key-1',
    grantId: null,
    grantGeneration: null,
    machine: null,
    rootPath: null,
    chatId: null,
    expiresAt: new Date('2030-01-01T00:00:00Z'),
    claimedAt: new Date(0),
    createdAt: new Date(0),
    ...overrides,
  };
}

function finishInput(
  overrides: Partial<OwnerLoginFinish> = {},
): OwnerLoginFinish {
  return {
    loginId: 'login-1',
    grant: grantSecret(),
    expiresAt: new Date('2030-01-01T01:00:00Z'),
    fence: null,
    ...overrides,
  };
}

describe('OwnerMcpLogins', () => {
  it('hashes a state with SHA-256', () => {
    // `printf 'o.x' | sha256sum`
    expect(hashLoginState('o.x')).toBe(
      '67762e9f0de4bccadf25fb335049a2c36f3f7bf6452f7244844ce2d1f764163b',
    );
  });

  describe('start', () => {
    it('deletes the expired logins of the owner, then stores the login with the grant of its key', async () => {
      const test = setup({ selected: { stored_credentials: [grantRow()] } });

      await test.logins.start(startInput());

      expect(test.executed).toEqual([IDENTITY]);
      expect(test.statements.map(({ op, table }) => `${op} ${table}`)).toEqual([
        'delete mcp_oauth_logins',
        'select stored_credentials',
        'insert mcp_oauth_logins',
      ]);
      expect(test.statements[0]?.where).toEqual({
        sql: '(("mcp_oauth_logins"."owner_user_id" = $1) and ("mcp_oauth_logins"."expires_at" <= now()))',
        params: [OWNER],
      });
      expect(test.statements[1]?.where).toEqual(OWNER_GRANT_WHERE);
      expect(test.statements[1]?.locked).toBeUndefined();

      const values = test.statements[2]?.values;

      expect(values).toMatchObject({
        ownerUserId: OWNER,
        stateHash: hashLoginState('o.state-1'),
        serverName: 'docs',
        resource: `${GRANT_RESOURCE}/`,
        resourceKey: GRANT_RESOURCE,
        issuer: GRANT_ISSUER,
        redirectUri: 'https://stead.example/oauth/mcp/callback/x',
        clientSource: 'registered',
        clientId: 'client-1',
        tokenEndpointAuthMethod: 'client_secret_basic',
        registrationId: 'reg-1',
        registrationVersion: 4,
        verifierKeyId: grantRing.primary?.id,
        definitionDigest: 'digest-1',
        digestKeyId: 'key-1',
        grantId: 'grant-1',
        grantGeneration: 3,
        machine: 'devl',
        rootPath: '/srv/work',
        chatId: 'chat-1',
        expiresAt: new Date('2030-01-01T00:00:00Z'),
      });
      expect(JSON.stringify(values)).not.toContain('o.state-1');
      expect(JSON.stringify(values)).not.toContain('verifier-1');
    });

    it('records no grant, no registration, and no target when there are none', async () => {
      const test = setup();
      const { target: _target, chatId: _chat, ...declared } = startInput();

      await test.logins.start({
        ...declared,
        client: { ...declared.client, registration: undefined },
      });

      expect(test.statements[2]?.values).toMatchObject({
        registrationId: null,
        registrationVersion: null,
        grantId: null,
        grantGeneration: null,
        machine: null,
        rootPath: null,
        chatId: null,
      });
    });
  });

  describe('claim', () => {
    it('claims an unclaimed login of the owner and state in one statement', async () => {
      const test = setup({
        returned: {
          mcp_oauth_logins: [
            loginRow({
              grantId: 'grant-1',
              grantGeneration: 2,
              machine: 'devl',
              rootPath: '/srv/work',
              chatId: 'chat-1',
              registrationId: 'reg-1',
              registrationVersion: 4,
            }),
          ],
        },
      });

      const claimed = await test.logins.claim(OWNER, 'o.state-1');

      expect(test.statements.map(({ op }) => op)).toEqual(['update']);
      expect(test.statements[0]?.where).toEqual({
        sql: '(("mcp_oauth_logins"."owner_user_id" = $1) and ("mcp_oauth_logins"."state_hash" = $2) and (("mcp_oauth_logins"."claimed_at" is null)))',
        params: [OWNER, hashLoginState('o.state-1')],
      });
      expect(claimed).toStrictEqual({
        id: 'login-1',
        serverName: 'docs',
        resource: GRANT_RESOURCE,
        issuer: GRANT_ISSUER,
        issuerMetadata: { issuer: GRANT_ISSUER },
        client: {
          source: 'document',
          clientId: 'client-1',
          redirectUri: 'https://stead.example/oauth/mcp/callback',
          tokenEndpointAuthMethod: 'none',
          registration: { id: 'reg-1', version: 4 },
        },
        codeVerifier: 'verifier-1',
        digest: { digest: 'digest-1', keyId: 'key-1' },
        fence: { id: 'grant-1', generation: 2 },
        target: { machine: 'devl', rootPath: '/srv/work' },
        chatId: 'chat-1',
        expiresAt: new Date('2030-01-01T00:00:00Z'),
      });
    });

    it('sets only the claim time, to the time of the database', async () => {
      const test = setup({ returned: { mcp_oauth_logins: [loginRow()] } });

      await test.logins.claim(OWNER, 'o.state-1');

      const set = test.statements[0]?.set ?? {};
      const claimedAt = 'claimedAt' in set ? set.claimedAt : undefined;

      expect(Object.keys(set)).toEqual(['claimedAt']);
      expect(claimedAt instanceof SQL ? render(claimedAt).sql : undefined).toBe(
        'now()',
      );
    });

    it('records no fence for a row with half of one', async () => {
      const test = setup({
        returned: { mcp_oauth_logins: [loginRow({ grantGeneration: 2 })] },
      });

      await expect(
        test.logins.claim(OWNER, 'o.state-1'),
      ).resolves.toHaveProperty('fence', null);
    });

    it('maps a login with no grant, no target, and no Chat', async () => {
      const test = setup({ returned: { mcp_oauth_logins: [loginRow()] } });

      const claimed = await test.logins.claim(OWNER, 'o.state-1');

      expect(claimed?.fence).toBeNull();
      expect(claimed).not.toHaveProperty('target');
      expect(claimed).not.toHaveProperty('chatId');
      expect(claimed?.client).not.toHaveProperty('registration');
    });

    it('finds nothing for a state with no unclaimed login', async () => {
      await expect(
        setup().logins.claim(OWNER, 'o.state-1'),
      ).resolves.toBeUndefined();
    });

    it('returns no verifier when the key that sealed it is gone', async () => {
      const other = parseCredentialKeys([
        Buffer.alloc(32, 8).toString('base64'),
      ]);

      const sealed = sealLoginVerifier(
        other,
        { loginId: 'login-1', ownerUserId: OWNER },
        'v',
      );

      const test = setup({
        returned: {
          mcp_oauth_logins: [
            loginRow({ verifierKeyId: sealed.keyId, verifier: sealed.payload }),
          ],
        },
      });

      const claimed = await test.logins.claim(OWNER, 'o.state-1');

      expect(claimed?.codeVerifier).toBeUndefined();
      expect(() =>
        openLoginVerifier(
          other,
          { loginId: 'login-1', ownerUserId: OWNER },
          sealed,
        ),
      ).not.toThrow();
    });
  });

  it('discards one login by id on the owner lane', async () => {
    const test = setup();

    await test.logins.discard(OWNER, 'login-1');

    expect(test.executed).toEqual([IDENTITY]);
    expect(test.statements).toEqual([
      {
        op: 'delete',
        table: 'mcp_oauth_logins',
        where: { sql: '"mcp_oauth_logins"."id" = $1', params: ['login-1'] },
      },
    ]);
  });

  it('finds one binding of the owner by id', async () => {
    const test = setup({ selected: { mcp_grant_bindings: [{ id: 'b1' }] } });

    await expect(test.logins.binding(OWNER, 'b1')).resolves.toEqual({
      id: 'b1',
    });
    expect(test.statements[0]?.where).toEqual({
      sql: '(("mcp_grant_bindings"."owner_user_id" = $1) and ("mcp_grant_bindings"."id" = $2))',
      params: [OWNER, 'b1'],
    });
  });

  it('reads the challenge scope of the owner grant, and nothing without one', async () => {
    const test = setup({ selected: { stored_credentials: [grantRow()] } });

    await expect(
      test.logins.challengeScope(OWNER, grantSecret()),
    ).resolves.toBe('write');
    expect(test.statements[0]).toMatchObject({ where: OWNER_GRANT_WHERE });
    expect(test.statements[0]?.locked).toBeUndefined();
    await expect(
      setup().logins.challengeScope(OWNER, grantSecret()),
    ).resolves.toBeUndefined();
    await expect(
      setup({
        selected: { stored_credentials: [grantRow({ keyId: 'gone' })] },
      }).logins.challengeScope(OWNER, grantSecret()),
    ).resolves.toBeUndefined();
  });

  describe('finish', () => {
    it('writes nothing when the login row is gone', async () => {
      const test = setup();

      await expect(test.logins.finish(OWNER, finishInput())).resolves.toBe(
        'login_gone',
      );
      expect(test.statements).toEqual([
        {
          op: 'delete',
          table: 'mcp_oauth_logins',
          where: { sql: '"mcp_oauth_logins"."id" = $1', params: ['login-1'] },
          returning: ['id'],
        },
      ]);
    });

    it('inserts the first grant and the binding, after the login row and a locked read', async () => {
      const test = setup({
        returned: { mcp_oauth_logins: [{ id: 'login-1' }] },
      });

      const written = await test.logins.finish(
        OWNER,
        finishInput({
          binding: {
            machine: 'devl',
            rootPath: '/srv/work',
            serverName: 'docs',
            digest: { digest: 'digest-1', keyId: 'key-1' },
          },
        }),
      );

      expect(written).toHaveProperty('grantId');
      expect(test.statements.map(({ op, table }) => `${op} ${table}`)).toEqual([
        'delete mcp_oauth_logins',
        'select stored_credentials',
        'insert stored_credentials',
        'select mcp_grant_bindings',
        'insert mcp_grant_bindings',
      ]);
      expect(test.statements[1]).toMatchObject({
        where: OWNER_GRANT_WHERE,
        locked: true,
      });
      expect(test.statements[2]?.values).toMatchObject({
        ownerUserId: OWNER,
        service: 'mcp',
        kind: 'oauth',
        resource: GRANT_RESOURCE,
        issuer: GRANT_ISSUER,
        grantGeneration: 1,
        expiresAt: new Date('2030-01-01T01:00:00Z'),
      });
      expect(test.statements[4]).toMatchObject({
        onConflict: true,
        values: {
          ownerUserId: OWNER,
          machine: 'devl',
          rootPath: '/srv/work',
          serverName: 'docs',
          resource: GRANT_RESOURCE,
          issuer: GRANT_ISSUER,
          definitionDigest: 'digest-1',
          digestKeyId: 'key-1',
        },
      });
    });

    it('records the canonical grant key on every `oauth` declaration of the URL', async () => {
      const test = setup({
        returned: {
          mcp_oauth_logins: [{ id: 'login-1' }],
          mcp_owner_servers: [{ name: 'other' }, { name: 'docs' }],
        },
      });

      await expect(
        test.logins.finish(
          OWNER,
          finishInput({ declaration: { name: 'docs', url: GRANT_RESOURCE } }),
        ),
      ).resolves.toHaveProperty('grantId');
      expect(test.statements[3]).toMatchObject({
        op: 'update',
        table: 'mcp_owner_servers',
        set: { resource: GRANT_RESOURCE, issuer: GRANT_ISSUER },
        where: {
          sql: '(("mcp_owner_servers"."owner_user_id" = $1) and ("mcp_owner_servers"."auth_mode" = $2) and ("mcp_owner_servers"."url" = $3))',
          params: [OWNER, 'oauth', GRANT_RESOURCE],
        },
      });
    });

    it('is a conflict when the declaration of the login no longer has its name and URL', async () => {
      const test = setup({
        returned: {
          mcp_oauth_logins: [{ id: 'login-1' }],
          mcp_owner_servers: [{ name: 'renamed' }],
        },
      });

      await expect(
        test.logins.finish(
          OWNER,
          finishInput({ declaration: { name: 'docs', url: GRANT_RESOURCE } }),
        ),
      ).resolves.toBe('store_conflict');
    });

    it('deletes the bindings that the new binding supersedes before it writes it', async () => {
      const test = setup({
        returned: { mcp_oauth_logins: [{ id: 'login-1' }] },
        selected: { mcp_grant_bindings: [{ id: 'old-1' }, { id: 'kept' }] },
      });

      const seen: Array<ReadonlyArray<unknown>> = [];

      await test.logins.finish(
        OWNER,
        finishInput({
          binding: {
            machine: 'devl',
            rootPath: '/srv/work',
            serverName: 'docs',
            digest: { digest: 'digest-1', keyId: 'key-1' },
            supersede: (rows) => {
              seen.push(rows);

              return ['old-1'];
            },
          },
        }),
      );

      expect(test.statements.map(({ op, table }) => `${op} ${table}`)).toEqual([
        'delete mcp_oauth_logins',
        'select stored_credentials',
        'insert stored_credentials',
        'select mcp_grant_bindings',
        'delete mcp_grant_bindings',
        'insert mcp_grant_bindings',
      ]);
      expect(seen).toEqual([[{ id: 'old-1' }, { id: 'kept' }]]);
      expect(test.statements[3]?.where).toEqual({
        sql: '(("mcp_grant_bindings"."owner_user_id" = $1) and ("mcp_grant_bindings"."machine" = $2) and ("mcp_grant_bindings"."root_path" = $3) and ("mcp_grant_bindings"."resource" = $4) and ("mcp_grant_bindings"."issuer" = $5))',
        params: [OWNER, 'devl', '/srv/work', GRANT_RESOURCE, GRANT_ISSUER],
      });
      expect(test.statements[4]?.where).toEqual({
        sql: '(("mcp_grant_bindings"."owner_user_id" = $1) and ("mcp_grant_bindings"."id" in ($2)))',
        params: [OWNER, 'old-1'],
      });
    });

    it('replaces the grant that the login recorded, with a new generation', async () => {
      const test = setup({
        returned: { mcp_oauth_logins: [{ id: 'login-1' }] },
        selected: { stored_credentials: [grantRow()] },
      });

      await expect(
        test.logins.finish(
          OWNER,
          finishInput({ fence: { id: 'grant-1', generation: 3 } }),
        ),
      ).resolves.toEqual({ grantId: 'grant-1' });
      expect(test.statements.map(({ op }) => op)).toEqual([
        'delete',
        'select',
        'update',
      ]);
      expect(test.statements[2]?.where).toEqual({
        sql: '"stored_credentials"."id" = $1',
        params: ['grant-1'],
      });
      expect(test.statements[2]?.set).toMatchObject({
        status: 'active',
        refreshOwner: null,
        expiresAt: new Date('2030-01-01T01:00:00Z'),
      });

      const set = test.statements[2]?.set ?? {};
      const updatedAt = 'updatedAt' in set ? set.updatedAt : undefined;

      expect(updatedAt instanceof SQL ? render(updatedAt).sql : undefined).toBe(
        'now()',
      );
    });

    it.each([
      ['a grant appeared since the start', null],
      ['another login replaced the grant', { id: 'grant-1', generation: 2 }],
      ['the grant was replaced by a new row', { id: 'grant-0', generation: 3 }],
    ])('stores nothing when %s', async (_name, fence) => {
      const test = setup({
        returned: { mcp_oauth_logins: [{ id: 'login-1' }] },
        selected: { stored_credentials: [grantRow()] },
      });

      await expect(
        test.logins.finish(OWNER, finishInput({ fence })),
      ).resolves.toBe('store_conflict');
      expect(test.statements.map(({ op }) => op)).toEqual(['delete', 'select']);
    });

    it('stores nothing when the recorded grant is gone', async () => {
      const test = setup({
        returned: { mcp_oauth_logins: [{ id: 'login-1' }] },
      });

      await expect(
        test.logins.finish(
          OWNER,
          finishInput({ fence: { id: 'grant-1', generation: 3 } }),
        ),
      ).resolves.toBe('store_conflict');
    });

    it('maps a unique violation of a concurrent grant insert to store_conflict', async () => {
      const test = setup({
        returned: { mcp_oauth_logins: [{ id: 'login-1' }] },
        failInsert: Object.assign(new Error('duplicate'), { code: '23505' }),
      });

      await expect(test.logins.finish(OWNER, finishInput())).resolves.toBe(
        'store_conflict',
      );
    });

    it('passes any other database failure through', async () => {
      const test = setup({
        returned: { mcp_oauth_logins: [{ id: 'login-1' }] },
        failInsert: Object.assign(new Error('down'), { code: '57P01' }),
      });

      await expect(test.logins.finish(OWNER, finishInput())).rejects.toThrow(
        'down',
      );
    });
  });
});

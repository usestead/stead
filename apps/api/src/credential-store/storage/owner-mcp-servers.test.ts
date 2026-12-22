import { getTableName, type Table } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type {
  McpOwnerServerRow,
  mcpOwnerServerLists,
  mcpOwnerServers,
  storedCredentials,
} from '../../db/schema';
import { parseCredentialKeys } from '../credential-keys';
import { openMcpHeader, sealPayload } from './credential-cipher';
import { OwnerMcpServers, type OwnerServerInput } from './owner-mcp-servers';

const OWNER = 'owner-a';
const ring = parseCredentialKeys([Buffer.alloc(32, 9).toString('base64')]);

/** What the store writes to one of its three tables. */
type WrittenValues =
  | typeof mcpOwnerServers.$inferInsert
  | typeof mcpOwnerServerLists.$inferInsert
  | typeof storedCredentials.$inferInsert
  | Partial<McpOwnerServerRow>;

type Statement = {
  readonly op: 'select' | 'insert' | 'update' | 'delete';
  readonly table: string;
  values?: WrittenValues;
  lock?: string;
  upsert?: boolean;
};

function row(overrides: Partial<McpOwnerServerRow> = {}): McpOwnerServerRow {
  return {
    id: 'server-1',
    ownerUserId: OWNER,
    name: 'docs',
    url: 'https://a.example/mcp',
    authMode: 'header',
    headerName: 'X-Api-Key',
    headerCredentialId: 'header-1',
    resource: null,
    issuer: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

/** Records each statement; a select answers `current`, a returning answers the written values. */
function setup(
  options: {
    readonly current?: McpOwnerServerRow;
    /** Another declaration of the same URL that logged in. */
    readonly sibling?: Pick<McpOwnerServerRow, 'resource' | 'issuer'>;
    readonly deleted?: { headerId: string | null };
    readonly failInsert?: Error;
    readonly keyless?: boolean;
  } = {},
) {
  const statements: Array<Statement> = [];

  const record = (op: Statement['op'], table: Table) => {
    const statement: Statement = { op, table: getTableName(table) };

    statements.push(statement);

    return statement;
  };

  const selected = options.current === undefined ? [] : [options.current];

  const tx = {
    execute: () => Promise.resolve([]),
    select: () => ({
      from: (table: Table) => {
        const statement = record('select', table);

        return {
          where: () =>
            Object.assign(Promise.resolve(selected), {
              orderBy: () => Promise.resolve(selected),
              limit: () =>
                Promise.resolve(
                  options.sibling === undefined ? [] : [options.sibling],
                ),
              for: (lock: string) => {
                statement.lock = lock;

                return Promise.resolve(selected);
              },
            }),
        };
      },
    }),
    insert: (table: Table) => ({
      values: (values: WrittenValues) => {
        const statement = record('insert', table);

        statement.values = values;

        const failure = options.failInsert;

        if (failure !== undefined && statement.table === 'mcp_owner_servers') {
          return { returning: () => Promise.reject(failure) };
        }

        return Object.assign(Promise.resolve(), {
          returning: () => Promise.resolve([{ ...row(), ...values }]),
          onConflictDoUpdate: () => {
            statement.upsert = true;

            return Promise.resolve();
          },
        });
      },
    }),
    update: (table: Table) => ({
      set: (values: WrittenValues) => {
        const statement = record('update', table);

        statement.values = values;

        return {
          where: () => ({
            returning: () =>
              Promise.resolve([{ ...options.current, ...values }]),
          }),
        };
      },
    }),
    delete: (table: Table) => {
      record('delete', table);

      return {
        where: () =>
          Object.assign(Promise.resolve(), {
            returning: () =>
              Promise.resolve(
                options.deleted === undefined ? [] : [options.deleted],
              ),
          }),
      };
    },
  };

  const db = {
    transaction: <T>(work: (inner: typeof tx) => Promise<T>) => work(tx),
  };

  return {
    servers: new OwnerMcpServers(
      asDatabase(db),
      options.keyless === true ? parseCredentialKeys([]) : ring,
    ),
    statements,
    ops: () => statements.map(({ op, table }) => `${op} ${table}`),
  };
}

/** The sealed fields of the header row that the store inserted. */
const sealedRow = z.object({
  id: z.string(),
  keyId: z.string(),
  payloadFormat: z.number(),
  payload: z.instanceof(Buffer),
});

function asDatabase<D>(double: D): never {
  // SAFETY: the double implements the database members the store calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return double as never;
}

const header = (url = 'https://a.example/mcp', value?: string) =>
  ({
    name: 'docs',
    url,
    mode: 'header',
    header: { name: 'X-Api-Key', ...(value !== undefined && { value }) },
  }) satisfies OwnerServerInput;

describe('OwnerMcpServers', () => {
  it('stores a header row sealed to the origin, then the declaration, then raises the generation', async () => {
    const test = setup();

    await test.servers.create(OWNER, header(undefined, 'v-1'));

    expect(test.ops()).toEqual([
      'insert stored_credentials',
      'insert mcp_owner_servers',
      'insert mcp_owner_server_lists',
    ]);

    const [credential, server, list] = test.statements;

    expect(credential?.values).toMatchObject({
      ownerUserId: OWNER,
      service: 'mcp',
      kind: 'header',
      name: null,
      issuer: null,
      resource: 'https://a.example',
    });
    const sealed = sealedRow.parse(credential?.values);

    expect(sealed.payload.toString('utf8')).not.toContain('v-1');
    expect(
      openMcpHeader(
        ring,
        {
          id: sealed.id,
          ownerUserId: OWNER,
          name: null,
          service: 'mcp',
          kind: 'header',
          resource: 'https://a.example',
          issuer: null,
        },
        sealed,
      ),
    ).toEqual({ name: 'X-Api-Key', value: 'v-1' });
    expect(server?.values).toMatchObject({
      ownerUserId: OWNER,
      headerName: 'X-Api-Key',
      headerCredentialId: sealed.id,
    });
    expect(list).toMatchObject({
      values: { ownerUserId: OWNER, generation: 1 },
      upsert: true,
    });
  });

  it('stores no header row for another mode', async () => {
    const test = setup();

    await test.servers.create(OWNER, {
      name: 'docs',
      url: 'https://a.example/mcp',
      mode: 'none',
    });

    expect(test.ops()).toEqual([
      'insert mcp_owner_servers',
      'insert mcp_owner_server_lists',
    ]);
    expect(test.statements[0]?.values).toMatchObject({
      headerName: null,
      headerCredentialId: null,
    });
  });

  it('refuses a header value on an installation with no Credential key, and stores nothing', async () => {
    const test = setup({ keyless: true });

    await expect(
      test.servers.create(OWNER, {
        name: 'docs',
        url: 'https://a.example/mcp',
        mode: 'header',
        header: { name: 'X-Api-Key', value: 'v-1' },
      }),
    ).resolves.toEqual({ failure: 'key_missing' });
    expect(test.ops()).toEqual([]);
  });

  it('answers a name the owner already uses', async () => {
    const test = setup({
      failInsert: Object.assign(new Error('dup'), { code: '23505' }),
    });

    await expect(
      test.servers.create(OWNER, {
        name: 'DOCS',
        url: 'https://a.example/mcp',
        mode: 'none',
      }),
    ).resolves.toEqual({ failure: 'name_taken' });
  });

  it('passes any other database failure through', async () => {
    const test = setup({
      failInsert: Object.assign(new Error('down'), { code: '57P01' }),
    });

    await expect(
      test.servers.create(OWNER, {
        name: 'docs',
        url: 'https://a.example/mcp',
        mode: 'none',
      }),
    ).rejects.toThrow('down');
  });

  it('finds nothing to update for an id the owner does not hold', async () => {
    const test = setup();

    await expect(
      test.servers.update(OWNER, 'server-1', header(undefined, 'v')),
    ).resolves.toEqual({ failure: 'not_found' });
    expect(test.statements[0]).toMatchObject({
      table: 'mcp_owner_servers',
      lock: 'update',
    });
    expect(test.ops()).toEqual(['select mcp_owner_servers']);
  });

  it('keeps the header row when the name and the origin stay', async () => {
    const test = setup({ current: row() });

    await expect(
      test.servers.update(OWNER, 'server-1', header('https://a.example/v2')),
    ).resolves.toMatchObject({ row: { headerCredentialId: 'header-1' } });
    expect(test.ops()).toEqual([
      'select mcp_owner_servers',
      'update mcp_owner_servers',
      'insert mcp_owner_server_lists',
    ]);
  });

  it.each([
    ['a new origin', row(), header('https://b.example/mcp')],
    ['a new header name', row({ headerName: 'X-Other' }), header()],
    ['a purged value', row({ headerCredentialId: null }), header()],
    [
      'a switch to the mode header',
      row({ authMode: 'none', headerName: null, headerCredentialId: null }),
      header(),
    ],
  ])('needs a new value after %s', async (_name, current, input) => {
    const test = setup({ current });

    await expect(
      test.servers.update(OWNER, 'server-1', input),
    ).resolves.toEqual({ failure: 'header_value_required' });
    expect(test.ops()).toEqual(['select mcp_owner_servers']);
  });

  it('replaces the header row with a new value and deletes the old one', async () => {
    const test = setup({ current: row() });

    await test.servers.update(
      OWNER,
      'server-1',
      header('https://b.example/mcp', 'v-2'),
    );

    expect(test.ops()).toEqual([
      'select mcp_owner_servers',
      'insert stored_credentials',
      'update mcp_owner_servers',
      'delete stored_credentials',
      'insert mcp_owner_server_lists',
    ]);
    expect(test.statements[1]?.values).toMatchObject({
      resource: 'https://b.example',
    });
  });

  it('deletes the header row when the mode leaves header, and forgets the grant key of another URL', async () => {
    const test = setup({ current: row() });

    await test.servers.update(OWNER, 'server-1', {
      name: 'docs',
      url: 'https://b.example/mcp',
      mode: 'oauth',
    });

    expect(test.ops()).toEqual([
      'select mcp_owner_servers',
      'select mcp_owner_servers',
      'update mcp_owner_servers',
      'delete stored_credentials',
      'insert mcp_owner_server_lists',
    ]);
    expect(test.statements[2]?.values).toMatchObject({
      headerName: null,
      headerCredentialId: null,
      resource: null,
      issuer: null,
    });
  });

  it('A new declaration records the grant key of another one with its URL', async () => {
    const sibling = {
      resource: 'https://a.example/mcp',
      issuer: 'https://auth.example',
    };

    const test = setup({ current: row(), sibling });

    const input = {
      name: 'second',
      url: 'https://a.example/v2',
      mode: 'oauth',
    } satisfies OwnerServerInput;

    await expect(test.servers.create(OWNER, input)).resolves.toMatchObject({
      row: sibling,
    });
    await expect(
      test.servers.update(OWNER, 'server-1', input),
    ).resolves.toMatchObject({ row: sibling });
    await expect(
      test.servers.create(OWNER, { ...input, mode: 'none' }),
    ).resolves.toMatchObject({ row: { resource: null, issuer: null } });
  });

  it('A declaration that changes to oauth at the same URL records the grant key of another one', async () => {
    const sibling = {
      resource: 'https://a.example/mcp',
      issuer: 'https://auth.example',
    };

    const current = row();
    const test = setup({ current, sibling });

    await expect(
      test.servers.update(OWNER, 'server-1', {
        name: current.name,
        url: current.url,
        mode: 'oauth',
      }),
    ).resolves.toMatchObject({ row: sibling });
  });

  describe('the grant key of an oauth declaration', () => {
    const loggedIn = row({
      authMode: 'oauth',
      headerName: null,
      headerCredentialId: null,
      resource: 'https://a.example/mcp',
      issuer: 'https://auth.example',
    });

    it('stays when the URL stays', async () => {
      const test = setup({ current: loggedIn });

      await test.servers.update(OWNER, 'server-1', {
        name: 'renamed',
        url: loggedIn.url,
        mode: 'oauth',
      });

      expect(test.statements[1]?.values).not.toHaveProperty('resource');
    });

    it.each([
      ['the URL changes', { url: 'https://b.example/mcp', mode: 'oauth' }],
      ['the mode changes', { url: loggedIn.url, mode: 'none' }],
    ] as const)('is forgotten when %s', async (_, change) => {
      const test = setup({ current: loggedIn });

      await expect(
        test.servers.update(OWNER, 'server-1', { name: 'docs', ...change }),
      ).resolves.toMatchObject({ row: { resource: null, issuer: null } });
    });
  });

  it('deletes a declaration, then its header row, then raises the generation', async () => {
    const test = setup({ deleted: { headerId: 'header-1' } });

    await expect(test.servers.delete(OWNER, 'server-1')).resolves.toBe(true);
    expect(test.ops()).toEqual([
      'delete mcp_owner_servers',
      'delete stored_credentials',
      'insert mcp_owner_server_lists',
    ]);
  });

  it('finds nothing to delete for an id the owner does not hold', async () => {
    const test = setup();

    await expect(test.servers.delete(OWNER, 'server-1')).resolves.toBe(false);
    expect(test.ops()).toEqual(['delete mcp_owner_servers']);
  });

  it('lists the rows of the owner', async () => {
    const test = setup({ current: row() });

    await expect(test.servers.list(OWNER)).resolves.toEqual([row()]);
  });
});

describe('OwnerMcpServers.runtimeView', () => {
  type HeaderRow = typeof storedCredentials.$inferSelect;

  function headerRow(resource: string): HeaderRow {
    const binding = {
      id: 'header-1',
      ownerUserId: OWNER,
      name: null,
      service: 'mcp' as const,
      kind: 'header' as const,
      resource,
      issuer: null,
    };

    return {
      ...binding,
      ...sealPayload(ring, binding, { name: 'X-Api-Key', value: 'v-1' }),
      status: 'active',
      version: 1,
      expiresAt: null,
      accountLabel: null,
      grantGeneration: null,
      refreshOwner: null,
      refreshLeaseUntil: null,
      exchangeVersion: null,
      exchangeStartedAt: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  }

  /** One owner lane: the generation row, then the declarations joined with their header rows. */
  function viewOf(
    generation: number | undefined,
    rows: ReadonlyArray<{
      server: McpOwnerServerRow;
      header: HeaderRow | null;
    }>,
  ) {
    const tx = {
      execute: () => Promise.resolve([]),
      select: () => ({
        from: () => ({
          where: () =>
            Promise.resolve(generation === undefined ? [] : [{ generation }]),
          leftJoin: () => ({
            where: () => ({ orderBy: () => Promise.resolve(rows) }),
          }),
        }),
      }),
    };

    const db = {
      transaction: <T>(work: (inner: typeof tx) => Promise<T>) => work(tx),
    };

    return new OwnerMcpServers(asDatabase(db), ring).runtimeView(OWNER);
  }

  it('opens a header value with the origin of its declaration', async () => {
    await expect(
      viewOf(3, [{ server: row(), header: headerRow('https://a.example') }]),
    ).resolves.toEqual({
      revision: '3|header-1',
      servers: [
        {
          name: 'docs',
          url: 'https://a.example/mcp',
          mode: 'header',
          header: { name: 'X-Api-Key', value: 'v-1' },
        },
      ],
    });
  });

  it('reads a value sealed to another origin, or one the purge removed, as missing', async () => {
    const moved = await viewOf(1, [
      { server: row(), header: headerRow('https://b.example') },
    ]);

    const purged = await viewOf(1, [
      { server: row({ headerCredentialId: null }), header: null },
    ]);

    expect(moved.servers).toEqual([
      expect.objectContaining({ mode: 'header', header: undefined }),
    ]);
    expect(purged).toEqual({
      revision: '1|',
      servers: [expect.objectContaining({ header: undefined })],
    });
  });

  it('keys a list with no generation row at 0, and keeps the other modes', async () => {
    await expect(
      viewOf(undefined, [
        {
          server: row({
            authMode: 'oauth',
            headerName: null,
            headerCredentialId: null,
          }),
          header: null,
        },
      ]),
    ).resolves.toEqual({
      revision: '0|',
      servers: [{ name: 'docs', url: 'https://a.example/mcp', mode: 'oauth' }],
    });
  });

  it('keys the list by every header row, in order', async () => {
    const second = { ...headerRow('https://a.example'), id: 'header-2' };

    const view = await viewOf(2, [
      { server: row(), header: headerRow('https://a.example') },
      {
        server: row({
          id: 'server-2',
          name: 'wiki',
          headerCredentialId: 'header-2',
        }),
        header: second,
      },
    ]);

    expect(view.revision).toBe('2|header-1,header-2');
  });

  it('passes a failure other than a decryption one through', async () => {
    await expect(
      viewOf(1, [
        {
          server: row({ url: 'not a url' }),
          header: headerRow('https://a.example'),
        },
      ]),
    ).rejects.toBeInstanceOf(TypeError);
  });
});

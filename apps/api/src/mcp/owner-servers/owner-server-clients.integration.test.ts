/**
 * The declared set of a Run attempt over the real store, with forced
 * row-level security (add-owner-mcp-oauth D9, D10, T8, T19): an attempt of
 * owner B reads only the declarations and header values of B, and a purged
 * value stops being sent at the next attempt start.
 */
import { randomBytes } from 'node:crypto';

import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import {
  Headers,
  fetch as undiciFetch,
  type fetch as UndiciFetch,
} from 'undici';
import { vi } from 'vitest';
import { z } from 'zod';

import { parseCredentialKeys } from '../../credential-store/credential-keys';
import { purgeKeyIds } from '../../credential-store/storage/credential-lane';
import {
  OwnerMcpServers,
  type OwnerServerInput,
} from '../../credential-store/storage/owner-mcp-servers';
import { insertUser } from '../../testing/owner-grant-rows';
import {
  createMcpTestFixture,
  mcpStreamableHttpInitialize,
  type McpFixtureResponse,
  type McpTestFixture,
} from '../../testing/mcp-test-fixture';
import { McpRuntimeService } from '../mcp-runtime.service';
import { OwnerServerClients } from './owner-server-clients';

const URL_A = 'https://mcp.example/mcp';
const VALUE_A = 'owner-a-header-value-71d0';
const VALUE_B = 'owner-b-header-value-0c3e';
const PUBLIC = [{ address: '93.184.216.34', family: 4 as const }];

const repeat = (count: number, response: McpFixtureResponse) =>
  Array.from({ length: count }, () => response);

const headerInput = (value?: string): OwnerServerInput => ({
  name: 'docs',
  url: URL_A,
  mode: 'header',
  header: { name: 'X-Api-Key', ...(value !== undefined && { value }) },
});

describe('declared sets of Run attempts against the database', () => {
  let sql: Sql;
  let db: ReturnType<typeof drizzle>;
  const ring = parseCredentialKeys([randomBytes(32).toString('base64')]);
  let servers: OwnerMcpServers;
  let fixture: McpTestFixture;
  const owners: Array<string> = [];
  const sent: Array<Headers> = [];
  const sets: Array<OwnerServerClients> = [];

  async function owner(tag: string): Promise<string> {
    const id = await insertUser(sql, tag);
    owners.push(id);

    return id;
  }

  async function declare(ownerUserId: string, input: OwnerServerInput) {
    const saved = await servers.create(ownerUserId, input);

    if (!('row' in saved)) throw new Error(saved.failure);

    return saved.row;
  }

  /** The declared sets of one worker process, over the real store. */
  function clients(store = servers): OwnerServerClients {
    const transport = vi.fn<typeof UndiciFetch>((_input, init) => {
      sent.push(new Headers(init?.headers));
      const { dispatcher: _pinned, ...forwarded } = init ?? {};

      return undiciFetch(fixture.url, forwarded);
    });

    const set = new OwnerServerClients(new McpRuntimeService({}), {
      declarations: (ownerUserId) => store.runtimeView(ownerUserId),
      egress: { resolve: () => Promise.resolve(PUBLIC), fetch: transport },
      oauth: {
        ring,
        access: () => {
          throw new Error('no oauth declaration here');
        },
        bindings: { ofEntry: () => Promise.resolve([]) },
        operatorServerIds: () => [],
        privateHosts: [],
        resolve: () => Promise.resolve(PUBLIC),
        protectedValues: () => [],
      },
    });

    sets.push(set);

    return set;
  }

  async function start(set: OwnerServerClients, ownerUserId: string) {
    const started = await set.startForChat(
      `chat-${ownerUserId}`,
      { ownerUserId, origin: 'owner' },
      'default',
    );

    await started.connected;
  }

  const valuesSent = () => sent.map((headers) => headers.get('x-api-key'));

  beforeAll(async () => {
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 2,
    });
    db = drizzle({ client: sql });
    servers = new OwnerMcpServers(db, ring);
    fixture = await createMcpTestFixture({
      $get: repeat(12, { kind: 'raw', status: 405, body: '' }),
      initialize: repeat(12, mcpStreamableHttpInitialize()),
      'notifications/initialized': repeat(12, {
        kind: 'raw',
        status: 204,
        body: '',
      }),
      'tools/list': repeat(12, {
        kind: 'json',
        body: {
          jsonrpc: '2.0',
          id: 1,
          result: {
            tools: [
              {
                name: 'search',
                description: 'Search.',
                inputSchema: { type: 'object', properties: {} },
              },
            ],
          },
        },
      }),
      $delete: repeat(12, { kind: 'raw', status: 204, body: '' }),
    });
  });

  afterEach(async () => {
    await Promise.all(sets.splice(0).map((set) => set.onModuleDestroy()));
    sent.splice(0);
  });

  afterAll(async () => {
    await fixture?.close();

    if (sql) {
      // An owner's header rows go with the owner: none may outlive this file.
      if (owners.length > 0) {
        await sql`DELETE FROM users WHERE id IN ${sql(owners)}`;
      }

      await sql.end();
    }
  });

  it('Another owner gets no declared server', async () => {
    const ownerA = await owner('set-a');
    const ownerB = await owner('set-b');
    await declare(ownerA, { name: 'docs', url: URL_A, mode: 'none' });

    const set = clients();

    await start(set, ownerB);
    await start(set, ownerA);

    expect(set.declaredNames(`chat-${ownerB}`)).toEqual([]);
    expect(set.snapshotCandidates(`chat-${ownerB}`, [])).toEqual([]);
    expect(
      set
        .resolverFor(`chat-${ownerB}`, undefined)
        .resolveDynamicTool('mcp__docs__search'),
    ).toEqual({ state: 'not_dynamic' });
    expect(set.serverStates(`chat-${ownerA}`)).toEqual([
      { id: 'docs', state: 'available' },
    ]);
  });

  it('Another owner cannot use the value', async () => {
    const ownerA = await owner('value-a');
    const ownerB = await owner('value-b');
    await declare(ownerA, headerInput(VALUE_A));
    await declare(ownerB, { name: 'docs', url: URL_A, mode: 'none' });

    await start(clients(), ownerB);

    expect(sent.length).toBeGreaterThan(0);
    expect(valuesSent().every((value) => value === null)).toBe(true);

    sent.splice(0);
    const ownerC = await owner('value-c');
    await declare(ownerC, headerInput(VALUE_B));

    await start(clients(), ownerC);

    expect(valuesSent().length).toBeGreaterThan(0);
    expect(valuesSent().every((value) => value === VALUE_B)).toBe(true);
  });

  it('The purge removes a header value, and the owner enters it again', async () => {
    const ownerA = await owner('purge-a');
    const removed = parseCredentialKeys([randomBytes(32).toString('base64')]);
    const sealedWithRemoved = new OwnerMcpServers(db, removed);
    const saved = await sealedWithRemoved.create(ownerA, headerInput(VALUE_A));

    if (!('row' in saved)) throw new Error(saved.failure);

    const set = clients(sealedWithRemoved);

    await start(set, ownerA);

    expect(set.serverStates(`chat-${ownerA}`)).toEqual([
      { id: 'docs', state: 'available' },
    ]);

    await purgeKeyIds(db, {
      missingKeyIds: [removed.primary?.id ?? ''],
      confirm: true,
    });
    sent.splice(0);

    // The purge raised no generation: the next attempt start still sees it.
    await start(set, ownerA);

    expect(set.serverStates(`chat-${ownerA}`)).toEqual([
      { id: 'docs', state: 'unavailable', reason: 'header_missing' },
    ]);
    expect(sent).toEqual([]);

    await servers.update(ownerA, saved.row.id, headerInput(VALUE_B));

    const entered = clients();

    await start(entered, ownerA);

    expect(entered.serverStates(`chat-${ownerA}`)).toEqual([
      { id: 'docs', state: 'available' },
    ]);
    expect(valuesSent().every((value) => value === VALUE_B)).toBe(true);
  });
});

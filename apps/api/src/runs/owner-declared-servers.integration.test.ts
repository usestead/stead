/**
 * Whole Runs of owners with declared MCP servers (add-owner-mcp-oauth D9,
 * D10, T8, T19) on a real worker and Postgres. Only the address lookup and
 * the transport under the admitted fetch are scripted.
 *
 * Requires TEST_DATABASE_URL (throws without it); run by `test:integration`.
 */

import { randomBytes, randomUUID } from 'node:crypto';

import { isString } from '@workspace/runtime-safety';
import { Headers, fetch as undiciFetch } from 'undici';

import { OwnerMcpServers } from '../credential-store/mcp-grants';
import {
  createMcpTestFixture,
  mcpStreamableHttpInitialize,
  type McpFixtureResponse,
  type McpTestFixture,
} from '../testing/mcp-test-fixture';
import {
  answer,
  call,
  useSegmentsFixture,
} from '../testing/run-segments.test-fixture';
import { waitFor } from '../testing/support';
import { createUser, dispatchRun, seedRun } from '../testing/worker-harness';
import { RunEventsRepository, RunsRepository } from './runs-repository';
import { isTerminalRunStatus } from './run-status';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'owner-declared-servers.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

const SERVER_URL = 'https://mcp.example/mcp';
const TOOL = 'mcp__docs__search';
const HEADER_VALUE = 'owner-a-header-value-71d0';

/** One request that left the installation for a declared server. */
type Sent = { readonly url: string; readonly apiKey: string | null };

const repeat = (response: McpFixtureResponse) =>
  Array.from({ length: 12 }, () => response);

type JsonBody = Extract<McpFixtureResponse, { kind: 'json' }>['body'];

/** The client numbers its requests: `initialize` is 0, `tools/list` 1, the call 2. */
const result = (id: number, value: JsonBody): McpFixtureResponse => ({
  kind: 'json',
  body: { jsonrpc: '2.0', id, result: value },
});

describe('Runs of owners with declared MCP servers', () => {
  let server: McpTestFixture;
  const sent: Array<Sent> = [];

  const fx = useSegmentsFixture('owner-declared', {
    allowedTools: ['read'],
    credentialStore: { keys: [randomBytes(32).toString('base64')] },
    ownerServerCalls: true,
    ownerMcpEgress: {
      resolve: () => Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
      fetch: (input, init) => {
        sent.push({
          url: isString(input)
            ? input
            : 'url' in input
              ? input.url
              : input.href,
          apiKey: new Headers(init?.headers).get('x-api-key'),
        });

        const { dispatcher: _pinned, ...forwarded } = init ?? {};

        return undiciFetch(server.url, forwarded);
      },
    },
  });

  beforeAll(async () => {
    server = await createMcpTestFixture({
      $get: repeat({ kind: 'raw', status: 405, body: '' }),
      initialize: repeat(mcpStreamableHttpInitialize()),
      'notifications/initialized': repeat({
        kind: 'raw',
        status: 204,
        body: '',
      }),
      'tools/list': repeat(
        result(1, {
          tools: [
            {
              name: 'search',
              description: 'Search the docs of owner A.',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
        }),
      ),
      'tools/call': repeat(
        result(2, { content: [{ type: 'text', text: 'private answer' }] }),
      ),
      $delete: repeat({ kind: 'raw', status: 204, body: '' }),
    });
  });

  afterAll(async () => {
    await server?.close();
  });

  /** One Run of `userId` in a new Chat, whose model calls the declared tool. */
  async function runOf(userId: string) {
    const { tenantDb, models, queue } = fx.harness;
    const modelId = `owner-declared-${randomUUID()}`;
    const seeded = await seedRun({ tenantDb, userId, modelId });

    models.register(modelId, {
      kind: 'step-script',
      steps: [call('declared-call', TOOL, {}), answer('done')],
    });
    await dispatchRun({ queue, ...seeded, userId, modelId });

    const run = await waitFor(
      async () => {
        const found = await tenantDb.runAs(userId, (tx) =>
          new RunsRepository(tx).findById(seeded.runId, userId),
        );

        return found && isTerminalRunStatus(found.status) ? found : undefined;
      },
      40_000,
      `Run ${seeded.runId} to settle`,
    );

    const events = await tenantDb.runAs(userId, (tx) =>
      new RunEventsRepository(tx).listByRunId(seeded.runId, userId),
    );

    return {
      run,
      offered: models.declarations
        .filter((record) => record.modelId === modelId)
        .map(({ tools }) => tools.map(({ toolId }) => toolId)),
      calls: events.filter(({ eventType }) => eventType === 'tool.completed'),
    };
  }

  it('A Run of another owner sees no tool of a declared server and sends it nothing', async () => {
    const ownerB = await createUser(fx.harness.db, 'owner-declared-b');

    const saved = await fx.harness.moduleRef
      .get(OwnerMcpServers, { strict: false })
      .create(fx.userId, {
        name: 'docs',
        url: SERVER_URL,
        mode: 'header',
        header: { name: 'X-Api-Key', value: HEADER_VALUE },
      });

    expect(saved).toHaveProperty('row');

    // Owner A: the server connects with the value, and the switch allows its call.
    const ofA = await runOf(fx.userId);

    expect(ofA.run.status).toBe('completed');
    expect(ofA.offered[0]).toContain(TOOL);
    expect(ofA.calls[0]?.payload).toMatchObject({
      output: { status: 'success' },
    });
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent.map(({ apiKey }) => apiKey))).toEqual(
      new Set([HEADER_VALUE]),
    );

    // Owner B, while the client set of A is still connected in this worker.
    sent.splice(0);
    const ofB = await runOf(ownerB);

    expect(ofB.run.status).toBe('completed');
    expect(ofB.offered.length).toBeGreaterThan(0);
    expect(ofB.offered.flat().filter((id) => id.startsWith('mcp__'))).toEqual(
      [],
    );
    // Its model named the tool anyway: the call fails and stays inside.
    expect(ofB.calls).toHaveLength(1);
    expect(ofB.calls[0]?.payload).toHaveProperty('output.status', 'error');
    expect(sent).toEqual([]);
    expect(ofB.run.turnToolAvailability).not.toContainEqual(
      expect.objectContaining({ id: TOOL }),
    );
  });
});

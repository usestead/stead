/**
 * Whole Runs of owners with declared MCP servers (add-owner-mcp-oauth D9,
 * D10, D11, T8, T19) on a real worker and Postgres. Only the address lookup and
 * the transport under the admitted fetch are scripted, for the server and for
 * its authorization server alike (L23).
 *
 * Requires TEST_DATABASE_URL (throws without it); run by `test:integration`.
 */

import { randomBytes, randomUUID } from 'node:crypto';

import { isString } from '@workspace/runtime-safety';
import { Headers, Response, fetch as undiciFetch } from 'undici';

import { McpClientRegistrations } from '../credential-store/mcp-client-registrations';
import {
  OwnerMcpGrants,
  OwnerMcpLogins,
  OwnerMcpServers,
} from '../credential-store/mcp-grants';
import { parseCredentialKeys } from '../credential-store/credential-keys';
import type { McpFetchDeps } from '../mcp/egress/mcp-fetch';
import { McpClientRegistry } from '../mcp/oauth/client-registry';
import { disconnectOwnerGrant } from '../mcp/owner-grants/owner-grant-disconnect';
import { connectDeclaration } from '../mcp/owner-logins/owner-connect';
import {
  completeOwnerLogin,
  ownerLoginFetch,
} from '../mcp/owner-logins/owner-login';
import {
  ownerLoginDeps,
  ownerLoginRouteDeps,
  readDeclaredEntry,
} from '../mcp/owner-logins/owner-login-wiring';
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

/** An OAuth server of the owner, its authorization server, and the token that server issues. */
const OAUTH_URL = 'https://tasks.example/mcp';
const OAUTH_TOOL = 'mcp__tasks__search';
const ISSUER = 'https://auth.example';
const CODE = 'code-of-owner-a';
const ACCESS_TOKEN = 'access-token-of-owner-a';
const KEY = randomBytes(32).toString('base64');

const CLIENT = {
  issuer: ISSUER,
  clientId: 'stead-client',
  tokenEndpointAuthMethod: 'none',
} as const;

const DOCUMENTS = new Map([
  [
    'https://tasks.example/.well-known/oauth-protected-resource/mcp',
    { resource: OAUTH_URL, authorization_servers: [ISSUER] },
  ],
  [
    `${ISSUER}/.well-known/oauth-authorization-server`,
    {
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/authorize`,
      token_endpoint: `${ISSUER}/token`,
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    },
  ],
]);

/** The metadata documents and the token endpoint; any other URL is not theirs. */
async function authorizationAnswer(
  url: string,
  init: Parameters<typeof undiciFetch>[1],
): Promise<Response | undefined> {
  if (url === `${ISSUER}/token`) {
    const body = new URLSearchParams(await new Response(init?.body).text());

    return body.get('code') === CODE
      ? Response.json({ access_token: ACCESS_TOKEN, token_type: 'Bearer' })
      : Response.json({ error: 'invalid_grant' }, { status: 400 });
  }

  const document = DOCUMENTS.get(url);

  return document && Response.json(document);
}

const resolve: McpFetchDeps['resolve'] = () =>
  Promise.resolve([{ address: '93.184.216.34', family: 4 }]);

/** One request that left the installation for a declared server. */
type Sent = {
  readonly url: string;
  readonly apiKey: string | null;
  readonly authorization: string | null;
};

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

  /** The scripted network: records each request, then answers as its host would. */
  const transport: typeof undiciFetch = async (input, init) => {
    const url = isString(input)
      ? input
      : 'url' in input
        ? input.url
        : input.href;

    const headers = new Headers(init?.headers);
    const authorization = headers.get('authorization');

    sent.push({ url, apiKey: headers.get('x-api-key'), authorization });
    const answered = await authorizationAnswer(url, init);

    if (answered !== undefined) return answered;

    if (url === OAUTH_URL && authorization !== `Bearer ${ACCESS_TOKEN}`) {
      return new Response(null, {
        status: 401,
        headers: { 'www-authenticate': 'Bearer' },
      });
    }

    const { dispatcher: _pinned, ...forwarded } = init ?? {};

    return undiciFetch(server.url, forwarded);
  };

  const fx = useSegmentsFixture('owner-declared', {
    allowedTools: ['read'],
    credentialStore: { keys: [KEY] },
    ownerServerCalls: true,
    ownerMcpEgress: { resolve, fetch: transport },
  });

  beforeEach(() => {
    sent.splice(0);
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

  /** One Run of `userId`, in a new Chat unless one is given, whose model calls `tool`. */
  async function runOf(userId: string, tool = TOOL, chatId?: string) {
    const { tenantDb, models, queue } = fx.harness;
    const modelId = `owner-declared-${randomUUID()}`;
    const seeded = await seedRun({ tenantDb, userId, modelId, chatId });

    models.register(modelId, {
      kind: 'step-script',
      steps: [call('declared-call', tool, {}), answer('done')],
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
      chatId: seeded.chatId,
      cards: events
        .filter(({ eventType }) => eventType === 'run.mcp_login_card')
        .map(({ payload }) => payload),
      offered: models.declarations
        .filter((record) => record.modelId === modelId)
        .map(({ tools }) => tools.map(({ toolId }) => toolId)),
      calls: events.filter(({ eventType }) => eventType === 'tool.completed'),
    };
  }

  /** The production login and disconnect of an owner over the scripted network. */
  function ownerLogin() {
    const get = <T>(token: new (...args: Array<never>) => T) =>
      fx.harness.moduleRef.get(token, { strict: false });

    const [logins, servers] = [get(OwnerMcpLogins), get(OwnerMcpServers)];

    const disconnect = {
      grants: get(OwnerMcpGrants),
      registrations: get(McpClientRegistrations),
      clients: [CLIENT],
      privateHosts: [],
      resolve,
      protect: () => undefined,
    };

    const registry = new McpClientRegistry({
      store: disconnect.registrations,
      settings: { clients: [CLIENT], clientMetadataDocument: false },
      webOrigin: 'https://stead.example',
      resolve,
    });

    const login = {
      ...ownerLoginDeps(disconnect, logins, registry, {
        ring: parseCredentialKeys([KEY]),
        readEntry: () => Promise.resolve(undefined),
        readDeclared: (owner, name) => readDeclaredEntry(servers, owner, name),
      }),
      fetchFor: () => ownerLoginFetch([], resolve, transport),
    };

    return {
      servers,
      disconnect,
      login,
      route: ownerLoginRouteDeps(
        login,
        { bindings: logins, declarations: servers },
        fx.harness.tenantDb,
      ),
    };
  }

  it('An owner declares a server, logs in, uses its tool, disconnects, and gets a notice', async () => {
    const { servers, disconnect, login, route } = ownerLogin();
    const owner = await createUser(fx.harness.db, 'owner-declared-oauth');

    const saved = await servers.create(owner, {
      name: 'tasks',
      url: OAUTH_URL,
      mode: 'oauth',
    });

    if (!('row' in saved)) throw new Error('The declaration was refused.');

    const offer = await connectDeclaration(route, owner, saved.row.id);
    const authorization = new URL(offer?.authorizationUrl ?? '');

    expect(offer).toMatchObject({
      serverName: 'tasks',
      resourceOrigin: 'https://tasks.example',
      issuerHost: 'auth.example',
    });
    expect(authorization.searchParams.get('resource')).toBe(OAUTH_URL);

    await expect(
      completeOwnerLogin(login, owner, {
        code: CODE,
        state: authorization.searchParams.get('state') ?? '',
        iss: ISSUER,
        // The callback page reads it from the path the server redirects to.
        segment: authorization.searchParams
          .get('redirect_uri')
          ?.split('/')
          .at(-1),
      }),
    ).resolves.toMatchObject({ serverName: 'tasks' });

    // The Run connects with the token of the owner and calls the tool.
    sent.splice(0);
    const connected = await runOf(owner, OAUTH_TOOL);

    expect(connected.run.status).toBe('completed');
    expect(connected.offered[0]).toContain(OAUTH_TOOL);
    expect(connected.calls[0]?.payload).toMatchObject({
      output: { status: 'success' },
    });
    expect(connected.cards).toEqual([]);
    expect(
      new Set(
        sent.flatMap((request) =>
          request.url === OAUTH_URL ? [request.authorization] : [],
        ),
      ),
    ).toEqual(new Set([`Bearer ${ACCESS_TOKEN}`]));

    const [grant] = await disconnect.grants.list(owner);

    // The scripted server issued no refresh token, so nothing is revoked.
    await expect(
      disconnectOwnerGrant(disconnect, owner, grant?.id ?? ''),
    ).resolves.toEqual({ revocation: 'not_attempted' });

    // The next Run of the same Chat: no token leaves, no tool, and one notice.
    sent.splice(0);

    const disconnected = await runOf(owner, OAUTH_TOOL, connected.chatId);

    expect(disconnected.run.status).toBe('completed');
    expect(disconnected.offered.flat()).not.toContain(OAUTH_TOOL);
    expect(disconnected.calls[0]?.payload).toHaveProperty(
      'output.status',
      'error',
    );
    expect(sent.map((request) => request.authorization)).not.toContain(
      `Bearer ${ACCESS_TOKEN}`,
    );
    expect(disconnected.cards).toEqual([
      { card: { serverName: 'tasks', action: 'settings' } },
    ]);
  });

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

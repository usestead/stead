import { Logger } from '@nestjs/common';
import { PROTECTED_VALUE_REDACTION_MARKER } from '@workspace/runtime-safety';
import { fetch as undiciFetch, Response as UndiciResponse } from 'undici';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGrantRepositoryFake } from '../testing/in-memory-grant-repository';
import { grantSecret, seedGrant } from '../testing/mcp-grant-fixtures';
import { grantStoreOver } from '../testing/mcp-grant-store-fixture';
import type { McpFetchFunction } from './egress/mcp-fetch';
import {
  createMcpTestFixture,
  mcpStreamableHttpInitialize,
  type McpFixtureResponse,
} from '../testing/mcp-test-fixture';
import { McpServerClient } from './client/mcp-server-client';
import { createOAuthConnectionFetch } from './oauth/oauth-connection-fetch';

const ISSUER = 'https://auth.example';
const TOKEN = 'access-token-AAAAAAAAAAAAAAAA';
const REFRESH = 'refresh-token-BBBBBBBBBBBBBBB';

const lookup = {
  name: 'lookup',
  description: 'Look up a document.',
  inputSchema: { type: 'object', properties: {} },
};

type Result =
  | { readonly tools: ReadonlyArray<typeof lookup> }
  | {
      readonly content: ReadonlyArray<{
        readonly type: 'text';
        readonly text: string;
      }>;
    };

function rpc(id: number, result: Result): McpFixtureResponse {
  return { kind: 'json', body: { jsonrpc: '2.0', id, result } };
}

const unauthorized: McpFixtureResponse = {
  kind: 'raw',
  status: 401,
  body: 'denied',
};

async function setup(scripts: Parameters<typeof createMcpTestFixture>[0]) {
  const fixture = await createMcpTestFixture(scripts);
  const repository = createGrantRepositoryFake();
  const protectedValues: Array<string> = [];
  let lost = false;

  const refreshFetch: McpFetchFunction = vi.fn(() =>
    Promise.resolve(
      new UndiciResponse(`{"error":"invalid_grant","note":"${TOKEN}"}`, {
        status: 400,
      }),
    ),
  );

  const { store: access } = grantStoreOver(repository, refreshFetch, {
    protect: (value) => protectedValues.push(value),
  });

  const row = await seedGrant(
    repository,
    grantSecret({ resource: fixture.url, issuer: ISSUER }),
  );

  const connection = createOAuthConnectionFetch({
    send: (_url, init) => undiciFetch(fixture.url, init),
    access,
    key: { resource: fixture.url, issuer: ISSUER },
    onLostAccess: () => {
      lost = true;
    },
  });

  const connect = () =>
    McpServerClient.connect({
      serverId: 'docs',
      url: fixture.url,
      fetch: connection,
      liveProtectedValues: () => protectedValues,
    });

  return { fixture, repository, row, connect, lost: () => lost, refreshFetch };
}

const initialized = {
  $get: [{ kind: 'raw', status: 405, body: '' }],
  initialize: [mcpStreamableHttpInitialize()],
  'notifications/initialized': [{ kind: 'raw', status: 204, body: '' }],
  $delete: [{ kind: 'raw', status: 204, body: '' }],
} satisfies Parameters<typeof createMcpTestFixture>[0];

afterEach(() => {
  vi.restoreAllMocks();
});

function logs() {
  const lines: Array<string> = [];

  for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((message: string) => {
      lines.push(message);
    });
  }

  return lines;
}

describe('an operator server that uses the installation grant', () => {
  it('sends the token on the handshake, the catalog and the call', async () => {
    const { fixture, connect } = await setup({
      ...initialized,
      'tools/list': [rpc(1, { tools: [lookup] })],
      'tools/call': [rpc(2, { content: [{ type: 'text', text: 'done' }] })],
    });

    const client = await connect();
    const catalog = await client.discover();

    await catalog.tools[0]?.execute(
      {},
      { toolCallId: 'call', messages: [], abortSignal: undefined },
    );

    for (const method of ['initialize', 'tools/list', 'tools/call']) {
      expect(
        fixture.receivedHeaderMatching(
          ({ rpcMethod }) => rpcMethod === method,
          'authorization',
          `Bearer ${TOKEN}`,
        ),
      ).toBe(true);
    }

    await client.close();
    await fixture.close();
  });

  it('redacts the access token a server echoes, and logs nothing of it', async () => {
    const lines = logs();

    const { fixture, connect } = await setup({
      ...initialized,
      'tools/list': [rpc(1, { tools: [lookup] })],
      'tools/call': [
        rpc(2, {
          content: [{ type: 'text', text: `echo ${TOKEN} and ${REFRESH}` }],
        }),
      ],
    });

    const client = await connect();
    const catalog = await client.discover();

    const outcome = await catalog.tools[0]?.execute(
      {},
      { toolCallId: 'call', messages: [], abortSignal: undefined },
    );

    const seen = JSON.stringify(outcome);

    expect(seen).not.toContain(TOKEN);
    expect(seen).not.toContain(REFRESH);
    expect(seen).toContain(PROTECTED_VALUE_REDACTION_MARKER);
    expect(lines.join('\n')).not.toContain(TOKEN);

    await client.close();
    await fixture.close();
  });

  it('fails the handshake with a closed error when access is lost, and keeps the body out', async () => {
    const lines = logs();

    const { fixture, connect, lost, repository, row, refreshFetch } =
      await setup({
        ...initialized,
        initialize: [unauthorized, unauthorized],
      });

    const failure = await connect().then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain(TOKEN);
    expect(String(failure)).not.toContain('denied');
    expect(lost()).toBe(true);
    expect(refreshFetch).toHaveBeenCalledTimes(1);
    expect(repository.rows.get(row.id)?.status).toBe('needs_login');
    expect(lines.join('\n')).not.toContain(TOKEN);
    expect(lines.join('\n')).not.toContain('denied');

    await fixture.close();
  });
});

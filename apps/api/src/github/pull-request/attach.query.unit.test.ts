import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../../chats/chats-repository';
import { users } from '../../db/schema/auth';
import { githubPullRequestMonitors } from '../../db/schema/monitors';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { TenantDbService, bindOwnerRunner } from '../../db/tenant-db.service';
import { loadInstanceConfig } from '../../instance-config/config-loader';
import { MAX_MONITORS_PER_CHAT } from '../../runs/monitor-store';
import {
  pullRequestNode,
  scriptedGithubApi,
  type ApiReply,
  type GraphqlCall,
  type NodeOptions,
} from '../../testing/github-pull-request-api';
import { compileToolPermissionMap } from '../../tools/permissions';
import type { ToolContext } from '../../tools/types';
import { dispatchWebAdapters } from '../../web/adapters/contract';
import type { WebRequestInit } from '../../web/web-adapters';
import { GITHUB_API_ORIGIN } from '../api/client';
import { createGithubAdapter } from '../read/adapter';
import { attachPullRequest } from './attach';
import { MAX_MONITOR_SECONDS } from './store';

let postgresContainer: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;
const owners: Array<string> = [];

beforeAll(async () => {
  postgresContainer = await startMigratedPostgres();
  client = postgres(postgresContainer.url, { max: 3 });
  tenantDb = new TenantDbService(drizzle({ client }));
}, 300_000);

afterAll(async () => {
  for (const id of owners)
    await tenantDb.runAs(id, (tx) => tx.delete(users).where(eq(users.id, id)));

  await client.end();
  await postgresContainer.stop();
});

async function chatContext(): Promise<ToolContext> {
  const ownerUserId = crypto.randomUUID();

  await tenantDb.runAs(ownerUserId, (tx) =>
    tx.insert(users).values({ id: ownerUserId }),
  );
  owners.push(ownerUserId);

  const chat = await tenantDb.runAs(ownerUserId, (tx) =>
    new ChatsRepository(tx).create({ ownerUserId, title: 'Pull request' }),
  );

  return {
    ownerDb: bindOwnerRunner(tenantDb, ownerUserId),
    userId: ownerUserId,
    chatId: chat.id,
    configuredCredentials: [],
    artifactReadable: true,
    permissionPolicy: compileToolPermissionMap(
      { monitor: { allow: true }, read: { allow: true } },
      'github-attach-integration',
    ),
  };
}

const failedContexts = (oid: string) => ({
  node: {
    commits: {
      nodes: [
        {
          commit: {
            oid,
            statusCheckRollup: {
              contexts: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    __typename: 'CheckRun',
                    id: 'CR_lint',
                    name: 'lint',
                    conclusion: 'FAILURE',
                  },
                  {
                    __typename: 'CheckRun',
                    id: 'CR_test',
                    name: 'test',
                    conclusion: 'SUCCESS',
                  },
                ],
              },
            },
          },
        },
      ],
    },
  },
});

/** Answers the arming read with `node`, and the CI read with one failed check. */
function api(node: NodeOptions) {
  return scriptedGithubApi((call: GraphqlCall): ApiReply =>
    call.query.includes('repository(')
      ? { data: { repository: { pullRequest: pullRequestNode(node) } } }
      : { data: failedContexts(node.head ?? 'a'.repeat(40)) },
  );
}

async function attach(
  context: ToolContext,
  github: ReturnType<typeof api>,
  input: { path: string; durationSeconds?: number },
  options: { token?: string; wake?: () => Promise<void> } = {},
) {
  return attachPullRequest(context, input, {
    token: options.token ?? 'secret',
    userAgent: 'test',
    createFetch: github.createFetch,
    wake: options.wake ?? (() => Promise.resolve()),
  });
}

const detailOf = (context: ToolContext, monitorId: string) =>
  tenantDb.runAs(context.userId, (tx) =>
    tx
      .select()
      .from(githubPullRequestMonitors)
      .where(eq(githubPullRequestMonitors.monitorId, monitorId)),
  );

describe('attachPullRequest', () => {
  it('returns one monitor for two spellings of one pull request', async () => {
    const context = await chatContext();
    const github = api({ id: `PR_${crypto.randomUUID()}` });

    const first = await attach(context, github, {
      path: 'https://github.com/Usestead/Stead/pull/7',
    });

    const second = await attach(context, github, {
      path: 'https://github.com/usestead/stead/pull/7',
    });

    expect(first).toMatchObject({
      status: 'success',
      source: 'https://github.com/usestead/stead/pull/7',
    });
    expect(second).toMatchObject({
      status: 'success',
      id: first.status === 'success' ? first.id : 'none',
    });
  });

  it('expires a monitor without a duration one day after the start', async () => {
    const context = await chatContext();
    const before = Date.now();

    const result = await attach(
      context,
      api({ id: `PR_${crypto.randomUUID()}` }),
      {
        path: 'https://github.com/usestead/stead/pull/7',
      },
    );

    if (result.status !== 'success')
      throw new Error('The monitor did not start.');

    const expiresAt = Date.parse(String(result.expiresAt));

    expect(expiresAt - before).toBeGreaterThanOrEqual(86_400_000 - 1000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(86_400_000);
  });

  it('starts quietly on a failing head: the result shows the failure and it is already reported', async () => {
    const context = await chatContext();
    const head = 'b'.repeat(40);

    const result = await attach(
      context,
      api({
        id: `PR_${crypto.randomUUID()}`,
        head,
        rollup: {
          state: 'FAILURE',
          checkRuns: [
            { state: 'FAILURE', count: 1 },
            { state: 'SUCCESS', count: 1 },
          ],
        },
      }),
      { path: 'https://github.com/usestead/stead/pull/7' },
    );

    expect(result).toMatchObject({
      status: 'success',
      baseline: { state: 'OPEN', head, ci: 'FAILURE' },
    });

    if (result.status !== 'success') return;

    const [detail] = await detailOf(context, String(result.id));

    expect(detail?.pending).toEqual([]);
    expect(detail?.ci).toMatchObject({
      [head]: { failedReported: ['CR_lint'], failureNoticed: true },
    });
    expect(detail?.ci).not.toMatchObject({
      [head]: { settledSignature: null },
    });
  });
});

describe('attachPullRequest arming', () => {
  const PATH = 'https://github.com/usestead/stead/pull/7';

  it.each([1, MAX_MONITOR_SECONDS])(
    'accepts a duration of %s seconds and expires the monitor after it',
    async (durationSeconds) => {
      const before = Date.now();

      const result = await attach(
        await chatContext(),
        api({ id: `PR_${crypto.randomUUID()}` }),
        { path: PATH, durationSeconds },
      );

      if (result.status !== 'success')
        throw new Error('The monitor did not start.');

      const lifetime = Date.parse(String(result.expiresAt)) - before;

      expect(lifetime).toBeGreaterThanOrEqual(durationSeconds * 1000 - 1000);
      expect(lifetime).toBeLessThanOrEqual(durationSeconds * 1000 + 5000);
    },
  );

  it('reports the baseline counts and reads a passing head once', async () => {
    const github = api({
      id: `PR_${crypto.randomUUID()}`,
      reviews: 2,
      comments: 3,
    });

    const result = await attach(await chatContext(), github, { path: PATH });

    expect(result).toMatchObject({
      status: 'success',
      baseline: { state: 'OPEN', ci: 'SUCCESS', reviews: 2, comments: 3 },
    });
    expect(github.calls).toHaveLength(1);
  });

  it('records a settled passing head as settled, and a pending or unchecked head as not', async () => {
    const context = await chatContext();

    const ciOf = async (node: NodeOptions) => {
      const head = 'c'.repeat(40);

      const result = await attach(
        context,
        api({ ...node, id: `PR_${crypto.randomUUID()}`, head }),
        { path: PATH },
      );

      if (result.status !== 'success')
        throw new Error('The monitor did not start.');

      const [detail] = await detailOf(context, String(result.id));

      return z
        .record(
          z.string(),
          z.object({
            failedReported: z.array(z.string()),
            failureNoticed: z.boolean(),
            settledSignature: z.string().nullable(),
          }),
        )
        .parse(detail?.ci)[head];
    };

    const settled = await ciOf({});

    expect(settled).toMatchObject({
      failedReported: [],
      failureNoticed: false,
    });
    expect(settled?.settledSignature).toEqual(expect.any(String));
    await expect(
      ciOf({
        rollup: {
          state: 'PENDING',
          checkRuns: [{ state: 'QUEUED', count: 1 }],
        },
      }),
    ).resolves.toMatchObject({ settledSignature: null });
    await expect(ciOf({ rollup: null })).resolves.toMatchObject({
      settledSignature: null,
    });
    await expect(
      ciOf({ rollup: { state: 'SUCCESS', checkRuns: [] } }),
    ).resolves.toMatchObject({ settledSignature: null });
  });

  it('rolls the arming back when the call is cancelled while it arms', async () => {
    const abort = new AbortController();
    const context = { ...(await chatContext()), abortSignal: abort.signal };

    await expect(
      attach(
        context,
        api({ id: `PR_${crypto.randomUUID()}` }),
        { path: PATH },
        { wake: () => Promise.resolve(abort.abort()) },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });

    const monitors = await tenantDb.runAs(context.userId, (tx) =>
      tx.select().from(githubPullRequestMonitors),
    );

    expect(monitors).toEqual([]);
  });

  it('treats activity after the start of the baseline read as new', async () => {
    const context = await chatContext();
    let answeredAt = new Date(0);

    const github = scriptedGithubApi((call: GraphqlCall): ApiReply => {
      answeredAt = new Date();

      return call.query.includes('repository(')
        ? { data: { repository: { pullRequest: pullRequestNode({}) } } }
        : { data: failedContexts('a'.repeat(40)) };
    });

    const result = await attach(context, github, { path: PATH });

    if (result.status !== 'success')
      throw new Error('The monitor did not start.');

    const [detail] = await detailOf(context, String(result.id));

    expect(detail.baselineAt.getTime()).toBeLessThanOrEqual(
      answeredAt.getTime(),
    );
  });

  it('wakes the poll chain once per armed monitor and not at the Chat cap', async () => {
    const context = await chatContext();
    const wake = vi.fn(() => Promise.resolve());

    const states: Array<string> = [];

    for (let index = 0; index <= MAX_MONITORS_PER_CHAT; index += 1) {
      const result = await attach(
        context,
        api({ id: `PR_${crypto.randomUUID()}` }),
        { path: PATH },
        { wake },
      );

      states.push(result.status === 'success' ? 'armed' : result.type);
    }

    expect(states.at(-1)).toBe('limit');
    expect(wake).toHaveBeenCalledTimes(MAX_MONITORS_PER_CHAT);
  });
});

describe('the GitHub token', () => {
  it('reaches api.github.com, and only it, for both read and monitor', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'stead-github-token-'));
    const configPath = join(directory, 'stead.config.json');

    writeFileSync(
      configPath,
      JSON.stringify({ github: { token: '{env:STEAD_TEST_GITHUB_TOKEN}' } }),
    );

    const config = loadInstanceConfig({
      STEAD_CONFIG_PATH: configPath,
      STEAD_TEST_GITHUB_TOKEN: 'one-token',
    });

    const adapterEntry = config.tools.webAdapters.find(
      ({ id }) => id === 'github',
    );

    if (adapterEntry?.use !== 'github')
      throw new Error('The github adapter is not enabled.');

    const readRequests: Array<{
      url: string;
      authorization: WebRequestInit['authorization'];
    }> = [];

    await dispatchWebAdapters(
      new URL('https://github.com/usestead/stead/pull/7'),
      [createGithubAdapter(adapterEntry)],
      {
        fetch: (url, init) => {
          readRequests.push({ url, authorization: init?.authorization });

          return Promise.resolve({
            type: 'http_status',
            message: 'refused by the test',
            httpStatus: 500,
          });
        },
      },
    );

    const github = api({ id: `PR_${crypto.randomUUID()}`, state: 'MERGED' });

    await attach(
      await chatContext(),
      github,
      { path: 'https://github.com/usestead/stead/pull/7' },
      { token: config.github.token },
    );

    const sent = [...readRequests, ...github.requests];

    const bearer = {
      origin: GITHUB_API_ORIGIN,
      value: 'Bearer one-token',
    };

    expect(readRequests.length).toBeGreaterThan(0);
    expect(github.requests.length).toBeGreaterThan(0);

    for (const request of sent) {
      expect(new URL(request.url).origin).toBe(GITHUB_API_ORIGIN);
      expect(request.authorization).toEqual(bearer);
    }
  });
});

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../../chats/chats-repository';
import { users } from '../../db/schema/auth';
import { githubPullRequestMonitors } from '../../db/schema/monitors';
import { TenantDbService, bindOwnerRunner } from '../../db/tenant-db.service';
import { loadInstanceConfig } from '../../instance-config/config-loader';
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

const databaseUrl = process.env['TEST_DATABASE_URL'];

if (databaseUrl === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

let client: Sql;
let tenantDb: TenantDbService;
const owners: Array<string> = [];

beforeAll(() => {
  client = postgres(databaseUrl, { max: 3 });
  tenantDb = new TenantDbService(drizzle({ client }));
});

afterAll(async () => {
  for (const id of owners)
    await tenantDb.runAs(id, (tx) => tx.delete(users).where(eq(users.id, id)));

  await client.end();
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

const FAILED_CONTEXTS = {
  node: {
    commits: {
      nodes: [
        {
          commit: {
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
};

/** Answers the arming read with `node`, and the CI read with one failed check. */
function api(node: NodeOptions) {
  return scriptedGithubApi((call: GraphqlCall): ApiReply =>
    call.query.includes('repository(')
      ? { data: { repository: { pullRequest: pullRequestNode(node) } } }
      : { data: FAILED_CONTEXTS },
  );
}

async function attach(
  context: ToolContext,
  github: ReturnType<typeof api>,
  input: { path: string; durationSeconds?: number },
  token = 'secret',
) {
  return attachPullRequest(context, input, {
    token,
    userAgent: 'test',
    createFetch: github.createFetch,
    wake: () => Promise.resolve(),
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
      config.github.token,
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

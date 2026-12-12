import { bindOwnerRunner } from '../../db/tenant-db.service';
import { compileToolPermissionMap } from '../../tools/permissions';
import type { ToolContext } from '../../tools/types';
import {
  pullRequestNode,
  scriptedGithubApi,
  type ApiReply,
} from '../../testing/github-pull-request-api';
import type { createApiFetch } from '../../web/api-fetch';
import { attachPullRequest } from './attach';

const URL_OK = 'https://github.com/usestead/stead/pull/7';

function setup(options: {
  token?: string | undefined;
  allowed?: boolean;
  policy?: Parameters<typeof compileToolPermissionMap>[0];
  node?: Parameters<typeof pullRequestNode>[0] | null;
  reply?: ApiReply;
}) {
  const api = scriptedGithubApi(
    () =>
      options.reply ?? {
        data: {
          repository: {
            pullRequest:
              options.node === null ? null : pullRequestNode(options.node),
          },
        },
      },
  );

  const run = vi.fn();
  const wake = vi.fn();

  const context: ToolContext = {
    ownerDb: bindOwnerRunner({ runAs: run }, 'owner'),
    userId: 'owner',
    chatId: 'chat',
    configuredCredentials: [],
    artifactReadable: true,
    permissionPolicy: compileToolPermissionMap(
      options.policy ??
        (options.allowed === false
          ? {}
          : { monitor: { allow: true }, read: { allow: true } }),
      'github-attach-test',
    ),
  };

  const attach = (input: { path: string; durationSeconds?: number }) =>
    attachPullRequest(context, input, {
      token: 'token' in options ? options.token : 'secret',
      userAgent: 'test',
      createFetch: api.createFetch,
      wake,
    });

  return { api, attach, run };
}

describe('attachPullRequest refusals', () => {
  it.each([
    ['a pull request sub-page', `${URL_OK}/files`],
    ['an issue URL', 'https://github.com/usestead/stead/issues/7'],
    ['a Bash locator', 'job://bash-1'],
  ])('rejects %s as invalid_path without a request', async (_name, path) => {
    const { api, attach } = setup({});

    await expect(attach({ path })).resolves.toEqual({
      status: 'error',
      type: 'invalid_path',
    });
    expect(api.calls).toEqual([]);
  });

  it.each([0, 604_801, 1.5])(
    'rejects a duration of %s without a request',
    async (durationSeconds) => {
      const { api, attach } = setup({});

      await expect(attach({ path: URL_OK, durationSeconds })).resolves.toEqual({
        status: 'error',
        type: 'invalid_duration',
      });
      expect(api.calls).toEqual([]);
    },
  );

  it('sends no request when the policy refuses the supplied URL', async () => {
    const { api, attach, run } = setup({ allowed: false });

    await expect(attach({ path: URL_OK })).resolves.toEqual({
      status: 'error',
      type: 'permission_denied',
    });
    expect(api.calls).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it('reports no_credential without a request when no token is configured', async () => {
    const { api, attach } = setup({ token: undefined });

    await expect(attach({ path: URL_OK })).resolves.toEqual({
      status: 'error',
      type: 'unavailable',
      reason: 'no_credential',
    });
    expect(api.calls).toEqual([]);
  });

  it('reports not_found for a pull request the token cannot see', async () => {
    const { attach } = setup({ node: null });

    await expect(attach({ path: URL_OK })).resolves.toEqual({
      status: 'error',
      type: 'not_found',
    });
  });

  it('reports unavailable when GitHub fails the read', async () => {
    const { attach, run } = setup({
      reply: { type: 'call_timeout', message: 'The request timed out.' },
    });

    await expect(attach({ path: URL_OK })).resolves.toEqual({
      status: 'error',
      type: 'unavailable',
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a pull request whose canonical URL the policy rejects', async () => {
    const { attach, run } = setup({
      node: { url: 'https://github.com/usestead/stead/pull/7' },
      policy: {
        monitor: { allow: true },
        read: {
          allow: true,
          reject: [
            {
              field: 'path',
              literal: 'https://github.com/usestead/stead/pull/7',
            },
          ],
        },
      },
    });

    await expect(
      attach({ path: 'https://github.com/Usestead/Stead/pull/7' }),
    ).resolves.toEqual({ status: 'error', type: 'permission_denied' });
    expect(run).not.toHaveBeenCalled();
  });

  it('reads no check list for a closed pull request whose head failed', async () => {
    const { api, attach } = setup({
      node: { state: 'CLOSED', rollup: { state: 'FAILURE' } },
    });

    await attach({ path: URL_OK });

    expect(api.calls).toHaveLength(1);
  });

  it.each(['MERGED', 'CLOSED'] as const)(
    'refuses a %s pull request as pr_closed and stores nothing',
    async (state) => {
      const { attach, run } = setup({ node: { state } });

      await expect(attach({ path: URL_OK })).resolves.toEqual({
        status: 'error',
        type: 'pr_closed',
      });
      expect(run).not.toHaveBeenCalled();
    },
  );

  it('releases the fetch session after the read', async () => {
    const { api, attach } = setup({ node: { state: 'MERGED' } });

    await attach({ path: URL_OK });

    expect(api.disposed).toBe(1);
  });
});

describe('attachPullRequest address admission', () => {
  it('applies read address rejects even when the Run bypasses permissions', async () => {
    const api = scriptedGithubApi(() => ({ data: {} }));

    const createFetch = vi.fn(
      (_options: Parameters<typeof createApiFetch>[0]) => api.createFetch(),
    );

    const context: ToolContext = {
      ownerDb: bindOwnerRunner({ runAs: vi.fn() }, 'owner'),
      userId: 'owner',
      chatId: 'chat',
      configuredCredentials: [],
      artifactReadable: true,
      permissionMode: 'bypass',
      permissionPolicy: compileToolPermissionMap(
        {
          monitor: { allow: true },
          read: {
            allow: true,
            reject: [{ field: 'path', regex: '^http://127\\.' }],
          },
        },
        'github-attach-bypass-test',
      ),
    };

    await attachPullRequest(
      context,
      { path: URL_OK },
      { token: 'secret', userAgent: 'test', createFetch, wake: vi.fn() },
    );

    const [[options]] = createFetch.mock.calls;

    expect(options.admitAddress('127.0.0.1', 'http://127.0.0.1/')).toBe(false);
  });

  it('records a refused address in the Run permission record', async () => {
    const api = scriptedGithubApi(() => ({ data: {} }));

    const createFetch = vi.fn(
      (_options: Parameters<typeof createApiFetch>[0]) => api.createFetch(),
    );

    const onDerivedDecision = vi.fn();

    await attachPullRequest(
      {
        ownerDb: bindOwnerRunner({ runAs: vi.fn() }, 'owner'),
        userId: 'owner',
        chatId: 'chat',
        configuredCredentials: [],
        artifactReadable: true,
        onDerivedDecision,
        permissionPolicy: compileToolPermissionMap(
          {
            monitor: { allow: true },
            read: {
              allow: true,
              reject: [{ field: 'path', regex: '^http://127\\.' }],
            },
          },
          'github-attach-record-test',
        ),
      },
      { path: URL_OK },
      { token: 'secret', userAgent: 'test', createFetch, wake: vi.fn() },
    );

    const [[options]] = createFetch.mock.calls;

    options.admitAddress('127.0.0.1', 'http://127.0.0.1/');

    expect(onDerivedDecision).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'address', url: 'http://127.0.0.1/' }),
    );
  });
});

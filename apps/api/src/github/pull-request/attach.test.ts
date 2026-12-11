import { bindOwnerRunner } from '../../db/tenant-db.service';
import { compileToolPermissionMap } from '../../tools/permissions';
import type { ToolContext } from '../../tools/types';
import {
  pullRequestNode,
  scriptedGithubApi,
} from '../../testing/github-pull-request-api';
import { attachPullRequest } from './attach';

const URL_OK = 'https://github.com/usestead/stead/pull/7';

function setup(options: {
  token?: string | undefined;
  allowed?: boolean;
  node?: Parameters<typeof pullRequestNode>[0] | null;
}) {
  const api = scriptedGithubApi(() => ({
    data: {
      repository: {
        pullRequest:
          options.node === null ? null : pullRequestNode(options.node),
      },
    },
  }));

  const run = vi.fn();
  const wake = vi.fn();

  const context: ToolContext = {
    ownerDb: bindOwnerRunner({ runAs: run }, 'owner'),
    userId: 'owner',
    chatId: 'chat',
    configuredCredentials: [],
    artifactReadable: true,
    permissionPolicy: compileToolPermissionMap(
      options.allowed === false
        ? {}
        : { monitor: { allow: true }, read: { allow: true } },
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

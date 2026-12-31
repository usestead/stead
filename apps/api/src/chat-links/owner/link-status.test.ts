import { bindOwnerRunner } from '../../db/tenant-db.service';
import { INSTALLATION_CREDENTIAL_KEY } from '../../github/api/client';
import { githubBackoff } from '../../github/rate-limit/backoff';
import { gitlabBackoff } from '../../gitlab/api/client';
import {
  pullRequestNode,
  scriptedGithubApi,
  type ApiReply,
  type GraphqlCall,
} from '../../testing/github-pull-request-api';
import {
  compileToolPermissionMap,
  type ToolPermissionMap,
} from '../../tools/permissions';
import type { PullRequestStatus } from '../../github/pull-request-status';
import type { ToolContext } from '../../tools/types';
import type { WebFetchFailure } from '../../web/web-adapters';
import {
  LinkStatusWindow,
  STATUS_WINDOW_MS,
  readLinkStatuses,
  statusFailureLog,
  type LinkStatusDeps,
} from './link-status';

const pr = (n: number, owner = 'usestead') =>
  `https://github.com/${owner}/stead/pull/${n}`;

const link = (n: number, owner = 'usestead') => ({
  id: `link-${String(n)}`,
  url: pr(n, owner),
  linkKey: pr(n, owner.toLowerCase()),
});

/** The pull request one alias returns. */
const pullRequest = (n: number, url: string, title = `Title ${String(n)}`) => ({
  ...pullRequestNode({
    url,
    rollup: {
      state: 'FAILURE',
      checkRuns: [
        { state: 'SUCCESS', count: 3 },
        { state: 'FAILURE', count: 1 },
      ],
      statuses: [{ state: 'SUCCESS', count: 1 }],
    },
  }),
  title,
  number: n,
  additions: 10,
  deletions: 2,
});

/** The aliased data: each alias holds the pull request its URL names. */
const aliases = (call: GraphqlCall) =>
  Object.fromEntries(
    Object.entries(call.variables)
      .filter(([name]) => name.startsWith('n'))
      .map(([name, value]) => {
        const index = name.slice(1);
        const n = Number(value);

        return [
          `p${index}`,
          {
            pullRequest: pullRequest(
              n,
              pr(n, String(call.variables[`o${index}`])),
            ),
          },
        ];
      }),
  );

const answer = (call: GraphqlCall): ApiReply => ({ data: aliases(call) });

function setup(
  options: {
    respond?: (call: GraphqlCall) => ApiReply;
    readGroup?: ToolPermissionMap[string];
    token?: string;
    gitlab?: { readonly token?: string };
    readOffered?: boolean;
  } = {},
) {
  const api = scriptedGithubApi(options.respond ?? answer);

  const failures: Array<{
    failure: WebFetchFailure;
    links: number;
    forge: string;
  }> = [];

  const permissionPolicy = compileToolPermissionMap(
    { read: options.readGroup ?? { allow: true } },
    'chat-links-status-test',
  );

  const context: ToolContext = {
    ownerDb: bindOwnerRunner({ runAs: vi.fn() }, 'owner'),
    userId: 'owner',
    chatId: 'chat',
    configuredCredentials: [],
    // A Run's bypass must not leak into the list's decisions.
    permissionMode: 'bypass',
    permissionPolicy,
  };

  const deps: LinkStatusDeps = {
    githubToken: 'token' in options ? options.token : 'secret',
    gitlab: options.gitlab,
    readOffered: options.readOffered ?? true,
    userAgent: 'test',
    permissionPolicy,
    createFetch: api.createFetch,
    onFailure: (failure, links, forge) =>
      failures.push({ failure, links, forge }),
  };

  return {
    api,
    failures,
    read: (links: ReadonlyArray<ReturnType<typeof link>>) =>
      readLinkStatuses(context, links, deps),
  };
}

afterEach(() => {
  githubBackoff.reset();
});

describe('readLinkStatuses', () => {
  it('reads every admitted link in one aliased request', async () => {
    const { api, read } = setup();

    const statuses = await read([link(7), link(8)]);

    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]?.variables).toEqual({
      o0: 'usestead',
      r0: 'stead',
      n0: 7,
      o1: 'usestead',
      r1: 'stead',
      n1: 8,
    });
    expect(api.calls[0]?.query).not.toContain('usestead');
    expect(api.disposed).toBe(1);
    expect(statuses.get('link-7')).toEqual({
      url: pr(7),
      title: 'Title 7',
      number: 7,
      state: 'OPEN',
      isDraft: false,
      additions: 10,
      deletions: 2,
      ci: { state: 'FAILURE', total: 5, passed: 4 },
    });
    expect(statuses.get('link-8')?.title).toBe('Title 8');
  });

  it('reports no CI for a head without checks', async () => {
    const { read } = setup({
      respond: () => ({
        data: {
          p0: {
            pullRequest: {
              ...pullRequestNode({ rollup: null }),
              title: 'T',
              number: 7,
              additions: 0,
              deletions: 0,
            },
          },
        },
      }),
    });

    expect((await read([link(7)])).get('link-7')?.ci).toBeNull();
  });

  it('sends nothing and shows no status without a token', async () => {
    const { api, read } = setup({ token: undefined });

    expect((await read([link(7)])).size).toBe(0);
    expect(api.calls).toHaveLength(0);
  });

  it('sends nothing and shows no status when read is not offered', async () => {
    const { api, read } = setup({ readOffered: false });

    expect((await read([link(7)])).size).toBe(0);
    expect(api.calls).toHaveLength(0);
  });

  it('sends no request for a link URL that read rejects', async () => {
    const { api, read } = setup({
      readGroup: {
        allow: true,
        reject: [{ field: 'path', regex: '/pull/7$' }],
      },
    });

    const statuses = await read([link(7), link(8)]);

    expect([...statuses.keys()]).toEqual(['link-8']);
    expect(api.calls[0]?.variables).toEqual({
      o0: 'usestead',
      r0: 'stead',
      n0: 8,
    });
  });

  it('reports a failure with the count of admitted links only', async () => {
    const { failures, read } = setup({
      readGroup: {
        allow: true,
        reject: [{ field: 'path', regex: '/pull/7$' }],
      },
      respond: () => ({
        type: 'http_status',
        message: 'The server answered HTTP 401.',
        httpStatus: 401,
      }),
    });

    await read([link(7), link(8), link(9)]);

    expect(failures.map(({ links }) => links)).toEqual([2]);
    expect(failures[0]?.failure.httpStatus).toBe(401);
  });

  it('judges the link key as a reject text', async () => {
    const { api, read } = setup({
      readGroup: {
        allow: true,
        reject: [{ field: 'path', literal: pr(7, 'usestead') }],
      },
    });

    expect((await read([link(7, 'Usestead')])).size).toBe(0);
    expect(api.calls).toHaveLength(0);
  });

  it('shows no status when read rejects the URL GitHub returns', async () => {
    const { read } = setup({
      readGroup: {
        allow: true,
        reject: [{ field: 'path', regex: '/moved/' }],
      },
      respond: (call) => ({
        data: {
          ...aliases(call),
          p0: {
            pullRequest: {
              ...pullRequestNode({
                url: 'https://github.com/usestead/moved/pull/7',
              }),
              title: 'Moved',
              number: 7,
              additions: 0,
              deletions: 0,
            },
          },
        },
      }),
    });

    const statuses = await read([link(7), link(8)]);

    expect([...statuses.keys()]).toEqual(['link-8']);
  });

  it('keeps both other statuses when one pull request of three is missing', async () => {
    const { read } = setup({
      respond: (call) => ({
        data: { ...aliases(call), p1: { pullRequest: null } },
      }),
    });

    const statuses = await read([link(7), link(8), link(9)]);

    expect([...statuses.keys()]).toEqual(['link-7', 'link-9']);
    expect(statuses.get('link-9')).toMatchObject({ number: 9 });
  });

  it('keeps the other statuses when one pull request is missing', async () => {
    const { read } = setup({
      respond: (call) => ({
        data: { ...aliases(call), p0: { pullRequest: null }, p2: null },
        errors: [{ type: 'NOT_FOUND', path: ['p2'] }],
      }),
    });

    const statuses = await read([link(7), link(8), link(9)]);

    expect([...statuses.keys()]).toEqual(['link-8']);
  });

  it('keeps both other statuses when one pull request of three is missing', async () => {
    const { read } = setup({
      respond: (call) => ({
        data: { ...aliases(call), p1: { pullRequest: null } },
      }),
    });

    const statuses = await read([link(7), link(8), link(9)]);

    expect([...statuses.keys()]).toEqual(['link-7', 'link-9']);
    expect(statuses.get('link-9')).toMatchObject({ number: 9 });
  });

  it('shows no status for an alias an error path names', async () => {
    const { read } = setup({
      respond: (call) => ({
        data: aliases(call),
        errors: [{ type: 'FORBIDDEN', path: ['p1'] }],
      }),
    });

    expect([...(await read([link(7), link(8)])).keys()]).toEqual(['link-7']);
  });

  it('shows no status when the request fails', async () => {
    const { read } = setup({
      respond: () => ({
        type: 'http_status',
        message: 'down',
        httpStatus: 502,
      }),
    });

    expect((await read([link(7)])).size).toBe(0);
  });

  it('sends nothing during a known rate limit wait', async () => {
    githubBackoff.observe(INSTALLATION_CREDENTIAL_KEY, {
      type: 'http_status',
      message: 'limited',
      httpStatus: 429,
      rateLimit: {},
    });

    const { api, read } = setup();

    expect((await read([link(7)])).size).toBe(0);
    expect(api.calls).toHaveLength(0);
  });
});

describe('merge request links', () => {
  const MR = 'https://gitlab.com/g/p/-/merge_requests/7';
  const mergeRequest = { id: 'mr-7', url: MR, linkKey: MR };

  const project = (webUrl = MR) => ({
    p0: {
      mergeRequests: {
        nodes: [
          {
            iid: '7',
            title: 'Merge me',
            webUrl,
            state: 'opened',
            draft: false,
            diffStatsSummary: { additions: 1, deletions: 2 },
            headPipeline: null,
          },
        ],
      },
    },
  });

  const both = (call: GraphqlCall): ApiReply =>
    'o0' in call.variables ? answer(call) : { data: project() };

  afterEach(() => {
    gitlabBackoff.reset();
  });

  it('reads both forges and keeps each link with its own status', async () => {
    const { api, read } = setup({ respond: both, gitlab: {} });
    const statuses = await read([mergeRequest, link(8)]);

    expect(statuses.get('mr-7')?.title).toBe('Merge me');
    expect(statuses.get('link-8')?.title).toBe('Title 8');
    expect(api.calls).toHaveLength(2);
  });

  it('needs no token of either forge', async () => {
    const { read } = setup({ respond: both, gitlab: {}, token: undefined });
    const statuses = await read([mergeRequest, link(8)]);

    expect([...statuses.keys()]).toEqual(['mr-7']);
  });

  it('sends nothing while the gitlab adapter is off', async () => {
    const { api, read } = setup({ respond: both });

    expect((await read([mergeRequest])).size).toBe(0);
    expect(api.calls).toHaveLength(0);
  });

  it('keeps the pull requests when GitLab fails', async () => {
    const { failures, read } = setup({
      gitlab: {},
      respond: (call) =>
        'o0' in call.variables
          ? answer(call)
          : { type: 'http_status', message: 'HTTP 503', httpStatus: 503 },
    });

    expect([...(await read([mergeRequest, link(8)])).keys()]).toEqual([
      'link-8',
    ]);
    expect(failures).toMatchObject([{ links: 1, forge: 'GitLab' }]);
  });

  it('sends nothing for a merge request that read rejects', async () => {
    const { api, read } = setup({
      respond: both,
      gitlab: {},
      readGroup: {
        allow: true,
        reject: [{ field: 'path', regex: '^https://gitlab\\.com/g/' }],
      },
    });

    expect((await read([mergeRequest])).size).toBe(0);
    expect(api.calls).toHaveLength(0);
  });

  it('hides a merge request whose returned URL read rejects', async () => {
    const { read } = setup({
      respond: () => ({
        data: project('https://gitlab.com/secret/p/-/merge_requests/7'),
      }),
      gitlab: {},
      readGroup: {
        allow: true,
        reject: [{ field: 'path', regex: '^https://gitlab\\.com/secret/' }],
      },
    });

    expect((await read([mergeRequest])).size).toBe(0);
  });
});

describe('statusFailureLog', () => {
  it('names the failure class and status and leaves out upstream text', () => {
    const line = statusFailureLog(
      {
        type: 'http_status',
        message: 'The server answered HTTP 429; retry after upstream-text.',
        httpStatus: 429,
        body: '{"message":"Bad credentials","token":"ghp_leaked"}',
        rejectedUrl: 'https://api.github.com/private/path',
      },
      3,
      'GitHub',
    );

    expect(line).toBe(
      'Chat link status read failed for 3 GitHub link(s): http_status 429.',
    );
    expect(line).not.toContain('upstream-text');
    expect(line).not.toContain('ghp_leaked');
    expect(line).not.toContain('private/path');
  });

  it('omits the status when the failure has none', () => {
    expect(
      statusFailureLog(
        { type: 'parse', message: 'The GitHub GraphQL response had no data.' },
        1,
        'GitLab',
      ),
    ).toBe('Chat link status read failed for 1 GitLab link(s): parse.');
  });
});

describe('LinkStatusWindow', () => {
  function windowed() {
    let now = 1_000_000;
    const window = new LinkStatusWindow(() => now);
    const read = vi.fn(() => Promise.resolve(new Map()));

    return {
      window,
      read,
      advance: (ms: number) => {
        now += ms;
      },
    };
  }

  it('sends one request for two lists in one minute', async () => {
    const { window, read, advance } = windowed();
    const links = [link(7)];

    await window.statuses('chat', links, read);
    advance(10_000);
    await window.statuses('chat', links, read);

    expect(read).toHaveBeenCalledOnce();
  });

  it('reads again once the window ends', async () => {
    const { window, read, advance } = windowed();
    const links = [link(7)];

    await window.statuses('chat', links, read);
    advance(STATUS_WINDOW_MS);
    await window.statuses('chat', links, read);

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads a new link at once', async () => {
    const { window, read, advance } = windowed();

    const status = (n: number): PullRequestStatus => ({
      url: pr(n),
      title: `Title ${String(n)}`,
      number: n,
      state: 'OPEN',
      isDraft: false,
      additions: 1,
      deletions: 0,
      ci: null,
    });

    read.mockResolvedValueOnce(new Map([['link-7', status(7)]]));
    read.mockResolvedValueOnce(
      new Map([
        ['link-7', status(7)],
        ['link-8', status(8)],
      ]),
    );

    await window.statuses('chat', [link(7)], read);
    advance(10_000);
    const after = await window.statuses('chat', [link(7), link(8)], read);
    await window.statuses('chat', [link(7)], read);

    expect(after.get('link-8')).toMatchObject({ number: 8 });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('reads again when another link replaces the only one', async () => {
    const { window, read } = windowed();

    await window.statuses('chat', [link(7)], read);
    await window.statuses('chat', [link(8)], read);

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('tells link sets apart by each id, not their concatenation', async () => {
    const { window, read } = windowed();
    const named = (id: string) => ({ ...link(7), id });

    await window.statuses('chat', [named('a'), named('bc')], read);
    await window.statuses('chat', [named('ab'), named('c')], read);

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps an unexpired entry when another Chat inserts', async () => {
    const { window, read, advance } = windowed();

    await window.statuses('chat-a', [link(7)], read);
    advance(10_000);
    await window.statuses('chat-b', [link(7)], read);
    await window.statuses('chat-a', [link(7)], read);

    expect(read).toHaveBeenCalledTimes(2);
    expect(window.size).toBe(2);
  });

  it('shares one pending request among concurrent lists', async () => {
    const { window } = windowed();
    let release = (_value: Map<string, never>) => {};

    const read = vi.fn(
      () =>
        new Promise<Map<string, never>>((resolve) => {
          release = resolve;
        }),
    );

    const first = window.statuses('chat', [link(7)], read);
    const second = window.statuses('chat', [link(7)], read);
    release(new Map<string, never>());

    await expect(Promise.all([first, second])).resolves.toHaveLength(2);
    expect(read).toHaveBeenCalledOnce();
  });

  it('keeps a failure for the window', async () => {
    const { window } = windowed();
    const read = vi.fn(() => Promise.reject(new Error('down')));

    await expect(window.statuses('chat', [link(7)], read)).resolves.toEqual(
      new Map(),
    );
    await window.statuses('chat', [link(7)], read);

    expect(read).toHaveBeenCalledOnce();
  });

  it('keeps the windows of other Chats apart', async () => {
    const { window, read } = windowed();

    await window.statuses('chat-a', [link(7)], read);
    await window.statuses('chat-b', [link(7)], read);

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('drops expired entries on insert', async () => {
    const { window, read, advance } = windowed();

    await window.statuses('chat-a', [link(7)], read);
    await window.statuses('chat-b', [link(7)], read);
    advance(STATUS_WINDOW_MS);
    await window.statuses('chat-c', [link(7)], read);

    expect(window.size).toBe(1);
  });
});

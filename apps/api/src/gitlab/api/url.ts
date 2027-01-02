/** The one GitLab instance the module serves. A self-managed host would be
 *  another value here and another key of `gitlab.instances`. */
export const GITLAB_HOST = 'gitlab.com';

export type GitlabThreadTarget = {
  readonly kind: 'issue' | 'merge-request';
  readonly project: string;
  readonly number: number;
};

export type GitlabPathTarget = {
  readonly kind: 'tree' | 'blob';
  readonly project: string;
  /** The decoded ref and path, which the URL does not separate. */
  readonly segments: ReadonlyArray<string>;
  /** The namespace `ref_type` names, when a branch and a tag share a name. */
  readonly refType: 'heads' | 'tags' | undefined;
};

export type GitlabProjectTarget = {
  readonly kind: 'project';
  readonly project: string;
};

export type GitlabCommitTarget = {
  readonly kind: 'commit';
  readonly project: string;
  readonly sha: string;
};

export type GitlabReleaseTarget =
  | {
      readonly kind: 'release';
      readonly project: string;
      readonly tag: string;
    }
  | {
      readonly kind: 'latest-release' | 'release-list';
      readonly project: string;
    };

export type GitlabJobTarget = {
  readonly kind: 'job';
  readonly project: string;
  readonly job: string;
};

export type GitlabTarget =
  | GitlabThreadTarget
  | GitlabPathTarget
  | GitlabProjectTarget
  | GitlabCommitTarget
  | GitlabReleaseTarget
  | GitlabJobTarget;

const PROJECT_SEGMENT = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,254}$/u;

/** A group nests at most 20 deep, and the project is one more segment. */
const MAX_PROJECT_SEGMENTS = 21;

const NUMBER = /^[1-9][0-9]{0,9}$/u;
const JOB_ID = /^[1-9][0-9]{0,18}$/u;
const COMMIT_SHA = /^[0-9a-f]{7,40}$/iu;
const INVALID_SEGMENT = /[\\\p{Cc}]/u;

/** A thread page from before GitLab put `/-/` after the project path. */
const OLD_THREAD_PATH = /^(.+)\/(issues|merge_requests)\/([1-9][0-9]{0,9})$/u;

/** GitLab's `TOP_LEVEL_ROUTES` (`lib/gitlab/path_regex.rb`): no group or user
 *  can have one of these names. */
const TOP_LEVEL_ROUTES: ReadonlySet<string> = new Set([
  'admin',
  'api',
  'assets',
  'dashboard',
  'explore',
  'groups',
  'health_check',
  'help',
  'import',
  'jwt',
  'login',
  'o',
  'oauth',
  'profile',
  'projects',
  'public',
  's',
  'search',
  'sitemap',
  'snippets',
  'unsubscribes',
  'uploads',
  'users',
  'v2',
]);

/** Words that follow a project path in a page from before `/-/`: GitLab's
 *  `PROJECT_WILDCARD_ROUTES`, and three pages that it still redirects. Without
 *  them `/g/p/tree/main` looks like a nested project. */
const PROJECT_ROUTES: ReadonlySet<string> = new Set([
  'badges',
  'blame',
  'blob',
  'builds',
  'commits',
  'create',
  'create_dir',
  'edit',
  'environments',
  'files',
  'find_file',
  'gitlab-lfs',
  'info',
  'issues',
  'merge_requests',
  'new',
  'pipelines',
  'preview',
  'raw',
  'refs',
  'tree',
  'update',
  'wikis',
]);

/** Matches the public GitLab pages the native adapter reads. */
export function parseGitlabUrl(source: URL): GitlabTarget | undefined {
  if (
    source.protocol !== 'https:' ||
    source.host !== GITLAB_HOST ||
    source.username !== '' ||
    source.password !== ''
  ) {
    return undefined;
  }

  const path = source.pathname.slice(1);
  const separator = path.indexOf('/-/');

  if (separator === -1) return parseBarePath(path.replace(/\/$/u, ''));

  const project = projectPath(path.slice(0, separator));

  if (project === undefined) return undefined;
  const [route = '', ...rest] = path.slice(separator + 3).split('/');

  return parseProjectPage(project, route, rest, source.searchParams);
}

/** A project page, or a thread URL without `/-/`. */
function parseBarePath(path: string): GitlabTarget | undefined {
  const thread = OLD_THREAD_PATH.exec(path);

  if (thread !== null) {
    const project = projectPath(thread[1]);

    return project === undefined
      ? undefined
      : {
          kind: thread[2] === 'issues' ? 'issue' : 'merge-request',
          project,
          number: Number(thread[3]),
        };
  }

  const project = projectPath(path);

  return project === undefined ? undefined : { kind: 'project', project };
}

function projectPath(path: string): string | undefined {
  const segments = path.split('/');

  const valid =
    segments.length >= 2 &&
    segments.length <= MAX_PROJECT_SEGMENTS &&
    !TOP_LEVEL_ROUTES.has(segments[0].toLowerCase()) &&
    segments.every(
      (segment, index) =>
        PROJECT_SEGMENT.test(segment) &&
        !/^\.{1,2}$|\.(?:git|atom)$/iu.test(segment) &&
        (index < 2 || !PROJECT_ROUTES.has(segment.toLowerCase())),
    );

  return valid ? path : undefined;
}

function parseProjectPage(
  project: string,
  route: string,
  rest: ReadonlyArray<string>,
  query: URLSearchParams,
): GitlabTarget | undefined {
  const [first] = rest;
  const only = rest.length === 1 ? first : undefined;

  switch (route) {
    case 'issues':
    case 'work_items':
      return threadTarget('issue', project, only);
    case 'merge_requests':
      return threadTarget('merge-request', project, only);
    case 'tree':
    case 'blob':
      return pathTarget(route, project, rest, query.get('ref_type'));
    case 'commit':
      return only !== undefined && COMMIT_SHA.test(only)
        ? { kind: 'commit', project, sha: only }
        : undefined;
    case 'releases':
      return releaseTarget(project, rest, query);
    case 'jobs':
      return only !== undefined && JOB_ID.test(only)
        ? { kind: 'job', project, job: only }
        : undefined;
    default:
      return undefined;
  }
}

function threadTarget(
  kind: GitlabThreadTarget['kind'],
  project: string,
  number: string | undefined,
): GitlabThreadTarget | undefined {
  return number !== undefined && NUMBER.test(number)
    ? { kind, project, number: Number(number) }
    : undefined;
}

function pathTarget(
  kind: GitlabPathTarget['kind'],
  project: string,
  rest: ReadonlyArray<string>,
  refType: string | null,
): GitlabPathTarget | undefined {
  const segments = decodeSegments(
    kind === 'tree' && rest.at(-1) === '' ? rest.slice(0, -1) : rest,
  );

  if (segments === undefined || segments.length < (kind === 'blob' ? 2 : 1)) {
    return undefined;
  }

  return {
    kind,
    project,
    segments,
    refType: refType === 'heads' || refType === 'tags' ? refType : undefined,
  };
}

function releaseTarget(
  project: string,
  rest: ReadonlyArray<string>,
  query: URLSearchParams,
): GitlabReleaseTarget | undefined {
  if (rest.length === 0) {
    // The list is keyset-paged, and the adapter reads its first page only.
    return query.has('after') || query.has('before')
      ? undefined
      : { kind: 'release-list', project };
  }

  if (rest.join('/') === 'permalink/latest') {
    return { kind: 'latest-release', project };
  }

  const tag = rest.length === 1 ? decodeSegments(rest) : undefined;

  return tag === undefined
    ? undefined
    : { kind: 'release', project, tag: tag[0] };
}

/** Splits again after the decode, so an encoded slash in a branch name counts
 *  as a separator and no part can be `..`. */
function decodeSegments(
  segments: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined {
  let decoded: ReadonlyArray<string>;

  try {
    decoded = segments.map(decodeURIComponent);
  } catch {
    return undefined;
  }

  const valid = decoded.every((segment) =>
    segment
      .split('/')
      .every(
        (part) =>
          part !== '' &&
          part !== '.' &&
          part !== '..' &&
          !INVALID_SEGMENT.test(part),
      ),
  );

  return valid ? decoded : undefined;
}

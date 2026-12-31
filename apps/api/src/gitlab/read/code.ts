import {
  DIRECTORY_TRAVERSAL_BUDGET,
  fileMediaType,
  renderCollectedDirectory,
  type DirectoryListingEntry,
} from '@workspace/native-file-tools';
import { z } from 'zod';

import {
  MAX_ADAPTER_DOCUMENT_BYTES,
  primaryFailure,
  type WebAdapterOutcome,
  type WebFetchFailure,
} from '../../web/web-adapter-kit';
import type {
  GitlabCommitTarget,
  GitlabPathTarget,
  GitlabProjectTarget,
} from '../api/url';
import {
  bodyText,
  fieldLines,
  PAGE_SIZE,
  projectApi,
  type GitlabReadSession,
} from './session';

/** A commit lists at most this many files, as GitHub's does. */
const MAX_COMMIT_FILES = 3000;
const FULL_SHA = /^[0-9a-f]{40}$/iu;

const projectSchema = z.object({
  description: z.string().nullable(),
  default_branch: z.string().nullish(),
  visibility: z.string().optional(),
  readme_url: z.string().nullish(),
  web_url: z.string(),
});

const treeSchema = z.array(
  z.object({ name: z.string(), type: z.string(), mode: z.string() }),
);

type TreePage = z.infer<typeof treeSchema>;

type TreeAddress = {
  readonly project: string;
  readonly ref: string;
  readonly path: ReadonlyArray<string>;
};

const fileSchema = z.object({
  size: z.number().int(),
  encoding: z.string(),
  content: z.string(),
});

const refsSchema = z.array(z.object({ name: z.string() }));

const commitSchema = z.object({
  id: z.string(),
  message: z.string(),
  author_name: z.string(),
  authored_date: z.string(),
  web_url: z.string(),
});

const commitFilesSchema = z.array(
  z.object({
    old_path: z.string(),
    new_path: z.string(),
    new_file: z.boolean(),
    renamed_file: z.boolean(),
    deleted_file: z.boolean(),
    diff: z.string(),
    collapsed: z.boolean().nullish(),
    too_large: z.boolean().nullish(),
  }),
);

type CommitFile = z.infer<typeof commitFilesSchema>[number];

type Decoded =
  | { readonly kind: 'ok'; readonly content: string }
  | { readonly kind: 'failed'; readonly failure: 'binary' | 'too_large' };

export async function readProject(
  target: GitlabProjectTarget,
  source: URL,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  const primary = await session.json(projectApi(target.project), projectSchema);

  if (primary.kind === 'failed') return primaryFailure(primary.failure);
  const project = primary.value;
  const branch = project.default_branch ?? undefined;

  const listing =
    branch === undefined
      ? undefined
      : await loadRootListing(target.project, branch, source, session);

  const readme =
    branch === undefined
      ? undefined
      : await loadReadme(target.project, branch, project, session);

  return session.finish(
    [
      ...fieldLines([
        ['Description', project.description ?? 'none'],
        ['Default branch', branch ?? 'none'],
        ['Visibility', project.visibility],
      ]),
      ...(listing === undefined ? [] : ['', listing]),
      ...(readme === undefined ? [] : ['', '## README', '', readme]),
    ].join('\n'),
  );
}

async function loadRootListing(
  project: string,
  branch: string,
  source: URL,
  session: GitlabReadSession,
): Promise<string | undefined> {
  const root: TreeAddress = { project, ref: branch, path: [] };
  const first = await requestTree(root, session);

  if (first.kind === 'failed') {
    session.omit('tree', first.failure);

    return undefined;
  }

  const entries = await loadTree(root, first.value, session);
  const rendered = renderCollectedDirectory(source.href, entries);

  if (rendered.status !== 'success') {
    session.notes.push('tree omitted: too_large');

    return undefined;
  }

  return rendered.content.trimEnd();
}

/** The README of a project page, whose path GitLab states only in its URL. */
async function loadReadme(
  project: string,
  branch: string,
  { readme_url: url, web_url: web }: z.infer<typeof projectSchema>,
  session: GitlabReadSession,
): Promise<string | undefined> {
  const prefix = `${web}/-/blob/${branch}/`;

  if (url === null || url === undefined || !url.startsWith(prefix)) {
    return undefined;
  }

  const path = url.slice(prefix.length).split('/').map(decodeURIComponent);
  const loaded = await requestFile(project, branch, path, session);

  if (loaded.kind === 'failed') {
    session.omit('README', loaded.failure);

    return undefined;
  }

  const decoded = decodeFile(loaded.value);

  if (decoded.kind === 'failed') {
    session.notes.push(`README omitted: ${decoded.failure}`);

    return undefined;
  }

  return decoded.content;
}

export async function readTree(
  target: GitlabPathTarget,
  source: URL,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  const resolved = await resolveRef(target, session, (ref, path) =>
    requestTree({ project: target.project, ref, path }, session),
  );

  if (resolved.kind === 'failed') return primaryFailure(resolved.failure);
  const { ref, path, value } = resolved;

  return {
    kind: 'rendered',
    content: '',
    mediaType: undefined,
    directory: {
      displayPath: source.href,
      entries: await loadTree(
        { project: target.project, ref, path },
        value,
        session,
      ),
    },
    notes: session.notes,
  };
}

/** One level only: GitLab pages a recursive tree by 100 entries, so the child
 *  level a GitHub listing samples could cost dozens of requests. */
async function loadTree(
  address: TreeAddress,
  first: TreePage,
  session: GitlabReadSession,
): Promise<ReadonlyArray<DirectoryListingEntry>> {
  const entries = [...first];
  let last = first;

  for (
    let page = 2;
    last.length === PAGE_SIZE && entries.length <= DIRECTORY_TRAVERSAL_BUDGET;
    page += 1
  ) {
    const next = await requestTree(address, session, page);

    if (next.kind === 'failed') {
      session.omit('entries', next.failure);
      break;
    }

    last = next.value;
    entries.push(...last);
  }

  return entries.map(({ name, type, mode }) => ({
    name,
    kind: entryKind(type, mode),
  }));
}

function entryKind(type: string, mode: string): DirectoryListingEntry['kind'] {
  if (mode === '120000') return 'symlink';

  if (type === 'tree') return 'directory';

  return type === 'commit' ? 'special' : 'file';
}

function requestTree(
  { project, ref, path }: TreeAddress,
  session: GitlabReadSession,
  page = 1,
) {
  const query = new URLSearchParams({
    ref,
    path: path.join('/'),
    per_page: String(PAGE_SIZE),
    page: String(page),
  });

  return session.json(
    `${projectApi(project)}/repository/tree?${query}`,
    treeSchema,
  );
}

export async function readBlob(
  target: GitlabPathTarget,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  const resolved = await resolveRef(target, session, (ref, path) =>
    requestFile(target.project, ref, path, session),
  );

  if (resolved.kind === 'failed') return primaryFailure(resolved.failure);
  const decoded = decodeFile(resolved.value);

  if (decoded.kind === 'failed') return decoded;

  return {
    kind: 'rendered',
    content: decoded.content,
    mediaType: fileMediaType(resolved.path.join('/')),
    notes: session.notes,
  };
}

function requestFile(
  project: string,
  ref: string,
  path: ReadonlyArray<string>,
  session: GitlabReadSession,
) {
  return session.json(
    `${projectApi(project)}/repository/files/${encodeURIComponent(path.join('/'))}?${new URLSearchParams({ ref })}`,
    fileSchema,
  );
}

function decodeFile({
  size,
  encoding,
  content,
}: z.infer<typeof fileSchema>): Decoded {
  if (size > MAX_ADAPTER_DOCUMENT_BYTES) {
    return { kind: 'failed', failure: 'too_large' };
  }

  const bytes = Buffer.from(content, 'base64');

  // A length that differs from the size means the content is not the file.
  if (encoding !== 'base64' || bytes.length !== size || bytes.includes(0)) {
    return { kind: 'failed', failure: 'binary' };
  }

  try {
    return {
      kind: 'ok',
      content: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    };
  } catch {
    return { kind: 'failed', failure: 'binary' };
  }
}

type Requested<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'failed'; readonly failure: WebFetchFailure };

type Resolved<T> =
  | {
      readonly kind: 'ok';
      readonly value: T;
      readonly ref: string;
      readonly path: ReadonlyArray<string>;
    }
  | { readonly kind: 'failed'; readonly failure: WebFetchFailure };

/**
 * A URL does not say where its ref ends. The first segment is tried as the
 * ref. When GitLab does not know it, the branches and then the tags that the
 * rest of the URL starts with are looked up, and the longest one is used.
 */
async function resolveRef<T>(
  target: GitlabPathTarget,
  session: GitlabReadSession,
  request: (ref: string, path: ReadonlyArray<string>) => Promise<Requested<T>>,
): Promise<Resolved<T>> {
  const segments = target.segments.flatMap((segment) => segment.split('/'));

  const attempt = async (
    name: string,
    path: ReadonlyArray<string>,
    refType = target.refType,
  ): Promise<Resolved<T>> => {
    const ref = refType === undefined ? name : `refs/${refType}/${name}`;
    const result = await request(ref, path);

    return result.kind === 'ok' ? { ...result, ref, path } : result;
  };

  const initial = await attempt(segments[0], segments.slice(1));

  if (
    initial.kind === 'ok' ||
    initial.failure.httpStatus !== 404 ||
    segments.length === 1 ||
    FULL_SHA.test(segments[0])
  ) {
    return initial;
  }

  const refTypes =
    target.refType === undefined
      ? (['heads', 'tags'] as const)
      : [target.refType];

  for (const refType of refTypes) {
    const found = await searchRef(target.project, refType, segments, session);

    if (found.kind === 'failed') return found;

    if (found.value !== undefined) {
      const { length } = found.value.split('/');

      return attempt(found.value, segments.slice(length), refType);
    }
  }

  return initial;
}

/** The longest branch or tag that is a whole-segment prefix of the URL. A ref
 *  that the first request missed has at least two segments, so the search
 *  starts from two. A bot can own hundreds of branches below one prefix. */
async function searchRef(
  project: string,
  refType: 'heads' | 'tags',
  segments: ReadonlyArray<string>,
  session: GitlabReadSession,
): Promise<Requested<string | undefined>> {
  const resource = refType === 'heads' ? 'branches' : 'tags';
  const text = `${segments.join('/')}/`;
  let longest: string | undefined;

  for (let page = 1; ; page += 1) {
    const query = new URLSearchParams({
      search: `^${segments.slice(0, 2).join('/')}`,
      per_page: String(PAGE_SIZE),
      page: String(page),
    });

    const loaded = await session.json(
      `${projectApi(project)}/repository/${resource}?${query}`,
      refsSchema,
    );

    if (loaded.kind === 'failed') return loaded;

    for (const { name } of loaded.value) {
      if (text.startsWith(`${name}/`) && name.length > (longest?.length ?? 0)) {
        longest = name;
      }
    }

    if (loaded.value.length < PAGE_SIZE) return { kind: 'ok', value: longest };
  }
}

export async function readCommit(
  target: GitlabCommitTarget,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  const path = `${projectApi(target.project)}/repository/commits/${target.sha}`;
  const primary = await session.json(path, commitSchema);

  if (primary.kind === 'failed') return primaryFailure(primary.failure);
  const commit = primary.value;

  const files = await session.pages(
    'files',
    `${path}/diff`,
    commitFilesSchema,
    MAX_COMMIT_FILES,
  );

  if (files.length >= MAX_COMMIT_FILES) {
    session.notes.push('files omitted: too_large');
  }

  return session.finish(
    [
      `# Commit ${commit.id}`,
      '',
      bodyText(commit.message, 'No message.'),
      '',
      ...fieldLines([
        ['Author', commit.author_name],
        ['Date', commit.authored_date],
        ['URL', commit.web_url],
        ['Diff', `${commit.web_url}.diff`],
      ]),
      '',
      `## Files (${files.length})`,
      ...files.map(commitFileLine),
    ].join('\n'),
  );
}

function commitFileLine(file: CommitFile): string {
  const status = file.new_file
    ? 'added'
    : file.deleted_file
      ? 'removed'
      : file.renamed_file
        ? 'renamed'
        : 'modified';

  // GitLab reports no counts for a commit's files, so they come from the diff,
  // which it leaves out of a large file.
  const counts =
    file.collapsed === true || file.too_large === true
      ? 'counts unavailable'
      : `+${countLines(file.diff, '+')} -${countLines(file.diff, '-')}`;

  const from = file.renamed_file ? ` (renamed from ${file.old_path})` : '';

  return `- ${file.new_path} (${status}, ${counts})${from}`;
}

/** GitLab's diff text starts at the first hunk, so no `+++` line precedes it. */
function countLines(diff: string, sign: '+' | '-'): number {
  return diff.split('\n').filter((line) => line.startsWith(sign)).length;
}

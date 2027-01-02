import { z } from 'zod';

import {
  primaryFailure,
  type WebAdapterOutcome,
} from '../../web/web-adapter-kit';
import type {
  GitlabGraphqlResult,
  GitlabGraphqlVariables,
} from '../api/client';
import type { GitlabThreadTarget } from '../api/url';
import { checksLine, PIPELINE_FIELDS, pipelineSchema } from './pipeline';
import {
  bodyText,
  fieldLines,
  projectApi,
  type GitlabReadSession,
} from './session';

const threadSchema = z.object({
  iid: z.number().int(),
  title: z.string(),
  description: z.string().nullable(),
  state: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  labels: z.array(z.string()),
  web_url: z.string(),
  author: z.object({ username: z.string() }).nullable(),
});

const issueSchema = threadSchema.extend({
  confidential: z.boolean().optional(),
});

const mergeRequestSchema = threadSchema.extend({
  draft: z.boolean(),
  source_branch: z.string(),
  target_branch: z.string(),
  detailed_merge_status: z.string().optional(),
});

const noteSchema = z.object({
  id: z.string(),
  url: z.string().nullable(),
  createdAt: z.string(),
  body: z.string(),
  internal: z.boolean().nullable(),
  author: z.object({ username: z.string() }).nullable(),
  discussion: z
    .object({
      id: z.string(),
      resolvable: z.boolean(),
      resolved: z.boolean(),
    })
    .nullable(),
  position: z
    .object({
      newPath: z.string().nullable(),
      oldPath: z.string().nullable(),
      newLine: z.number().nullable(),
      oldLine: z.number().nullable(),
    })
    .nullish(),
});

type Note = z.infer<typeof noteSchema>;

const notesSchema = z.object({
  pageInfo: z.object({
    hasNextPage: z.boolean(),
    endCursor: z.string().nullable(),
  }),
  nodes: z.array(noteSchema),
});

const usersSchema = z.object({
  nodes: z.array(z.object({ username: z.string() })),
});

const reviewersSchema = z.object({
  nodes: z.array(
    z.object({
      username: z.string(),
      mergeRequestInteraction: z
        .object({ reviewState: z.string().nullable() })
        .nullable(),
    }),
  ),
});

const filesSchema = z.array(
  z.object({
    path: z.string(),
    additions: z.number().int(),
    deletions: z.number().int(),
  }),
);

/** System notes, such as "added 1 commit", are left out by the filter. */
const notesFields = (extra: string) =>
  `notes(filter: ONLY_COMMENTS, first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { id url createdAt body internal author { username }
      discussion { id resolvable resolved } ${extra} }
  }`;

const POSITION = 'position { newPath oldPath newLine oldLine }';

/** The alias gives both kinds of thread one place in the answer. */
const threadQuery = (kind: GitlabThreadTarget['kind'], selection: string) =>
  `query($project: ID!, $iid: String!, $after: String) {
    project(fullPath: $project) {
      thread: ${kind === 'issue' ? 'issue' : 'mergeRequest'}(iid: $iid) { ${selection} }
    }
  }`;

/** A section that does not match its schema is absent, and the rest stays. */
const optional = <T>(schema: z.ZodType<T>) =>
  schema.optional().catch(undefined);

const issueSections = z.object({
  movedTo: optional(z.object({ webUrl: z.string() }).nullable()),
  notes: optional(notesSchema),
});

const mergeRequestSections = z.object({
  approvedBy: optional(usersSchema),
  reviewers: optional(reviewersSchema),
  diffStats: optional(filesSchema),
  headPipeline: optional(pipelineSchema.nullable()),
  notes: optional(notesSchema),
});

type MergeRequestSections = Partial<z.infer<typeof mergeRequestSections>>;

const answerOf = <T>(sections: z.ZodType<T>) =>
  z.object({ project: z.object({ thread: sections.nullable() }).nullable() });

export async function readIssue(
  target: GitlabThreadTarget,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  const primary = await session.json(
    `${projectApi(target.project)}/issues/${target.number}`,
    issueSchema,
  );

  if (primary.kind === 'failed') return primaryFailure(primary.failure);
  const issue = primary.value;

  const loaded = await session.graphql(
    threadQuery('issue', `movedTo { webUrl } ${notesFields('')}`),
    variablesOf(target),
    answerOf(issueSections),
  );

  const sections = sectionsOf(session, loaded, ['comments']);
  const notes = await loadNotes(session, target, sections);

  return session.finish(
    [
      `# Issue #${issue.iid}: ${issue.title}`,
      '',
      ...fieldLines([
        ['State', issue.state],
        ['Confidential', issue.confidential === true ? 'yes' : undefined],
        ['Moved to', sections?.movedTo?.webUrl],
        ['Author', issue.author?.username],
        ...commonFields(issue),
      ]),
      '',
      ...bodySection(issue.description),
      ...commentsSection(notes),
    ].join('\n'),
  );
}

export async function readMergeRequest(
  target: GitlabThreadTarget,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  const primary = await session.json(
    `${projectApi(target.project)}/merge_requests/${target.number}`,
    mergeRequestSchema,
  );

  if (primary.kind === 'failed') return primaryFailure(primary.failure);
  const sections = await loadMergeRequest(target, session);
  const notes = await loadNotes(session, target, sections);

  return session.finish(renderMergeRequest(primary.value, sections, notes));
}

function renderMergeRequest(
  request: z.infer<typeof mergeRequestSchema>,
  sections: MergeRequestSections | undefined,
  notes: ReadonlyArray<Note>,
): string {
  return [
    `# Merge Request !${request.iid}: ${request.title}`,
    '',
    ...fieldLines([
      ['State', request.state],
      ['Draft', String(request.draft)],
      ['Author', request.author?.username],
      ['Source', request.source_branch],
      ['Target', request.target_branch],
      ['Reviews', reviewsLine(sections)],
      ['Merge status', request.detailed_merge_status],
      ['Checks', checksLine(sections?.headPipeline)],
      ...commonFields(request),
      ['Diff', `${request.web_url}.diff`],
    ]),
    '',
    ...bodySection(request.description),
    ...filesSection(sections?.diffStats),
    ...commentsSection(notes),
  ].join('\n');
}

/** Everything of a merge request that REST refuses an anonymous call or
 *  spreads over more requests. */
async function loadMergeRequest(
  target: GitlabThreadTarget,
  session: GitlabReadSession,
): Promise<MergeRequestSections | undefined> {
  const loaded = await session.graphql(
    threadQuery(
      'merge-request',
      `approvedBy(first: 100) { nodes { username } }
      reviewers(first: 100) { nodes { username mergeRequestInteraction { reviewState } } }
      diffStats { path additions deletions }
      headPipeline { ${PIPELINE_FIELDS} }
      ${notesFields(POSITION)}`,
    ),
    variablesOf(target),
    answerOf(mergeRequestSections),
  );

  const found = sectionsOf(session, loaded, [
    'reviews',
    'files',
    'checks',
    'comments',
  ]);

  if (found === undefined || loaded.kind === 'failed') return undefined;

  // A pipeline that failed to load is null too, and only the error tells it
  // from a merge request without one.
  const sections = loaded.failedAt('project', 'thread', 'headPipeline')
    ? { ...found, headPipeline: undefined }
    : found;

  if (sections.approvedBy === undefined || sections.reviewers === undefined) {
    session.omit('reviews');
  }

  if (sections.diffStats === undefined) session.omit('files');

  if (sections.headPipeline === undefined) session.omit('checks');

  return sections;
}

/** The sections of an answer, all absent when GitLab hides the thread, or
 *  nothing after a failed request, which notes each section once. */
function sectionsOf<T>(
  session: GitlabReadSession,
  loaded: GitlabGraphqlResult<{
    readonly project: { readonly thread: T | null } | null;
  }>,
  names: ReadonlyArray<string>,
): Partial<T> | undefined {
  if (loaded.kind === 'ok') return loaded.data.project?.thread ?? {};

  for (const name of names) session.omit(name, loaded.failure);

  return undefined;
}

function variablesOf(
  target: GitlabThreadTarget,
  after: string | null = null,
): GitlabGraphqlVariables {
  return { project: target.project, iid: String(target.number), after };
}

/** The comments of the first answer and of every page after it. */
async function loadNotes(
  session: GitlabReadSession,
  target: GitlabThreadTarget,
  first: { readonly notes?: z.infer<typeof notesSchema> } | undefined,
): Promise<ReadonlyArray<Note>> {
  if (first === undefined) return [];

  const notes: Array<Note> = [];
  let page = first.notes;

  for (;;) {
    if (page === undefined) {
      session.omit('comments');

      return notes;
    }

    notes.push(...page.nodes);

    const { hasNextPage, endCursor } = page.pageInfo;

    if (!hasNextPage || endCursor === null) return notes;

    const next = await session.graphql(
      threadQuery(
        target.kind,
        notesFields(target.kind === 'issue' ? '' : POSITION),
      ),
      variablesOf(target, endCursor),
      answerOf(z.object({ notes: optional(notesSchema) })),
    );

    if (next.kind === 'failed') {
      session.omit('comments', next.failure);

      return notes;
    }

    page = next.data.project?.thread?.notes;
  }
}

function reviewsLine(sections: MergeRequestSections | undefined): string {
  const { approvedBy, reviewers } = sections ?? {};

  if (approvedBy === undefined || reviewers === undefined) return 'unavailable';

  const changes = reviewers.nodes.filter(
    ({ mergeRequestInteraction }) =>
      mergeRequestInteraction?.reviewState === 'REQUESTED_CHANGES',
  );

  return (
    [
      namedCount(approvedBy.nodes, 'approved'),
      namedCount(changes, 'changes requested'),
    ]
      .filter((part) => part !== undefined)
      .join(', ') || 'none'
  );
}

function namedCount(
  users: ReadonlyArray<{ readonly username: string }>,
  label: string,
): string | undefined {
  return users.length === 0
    ? undefined
    : `${users.length} ${label} (${users.map(({ username }) => username).join(', ')})`;
}

function commonFields(thread: z.infer<typeof threadSchema>) {
  return [
    ['Created', thread.created_at],
    ['Updated', thread.updated_at],
    ['Labels', thread.labels.join(', ') || 'none'],
    ['URL', thread.web_url],
  ] as const;
}

function bodySection(description: string | null): Array<string> {
  return ['## Body', '', bodyText(description, 'No description provided.')];
}

function filesSection(
  files: z.infer<typeof filesSchema> | undefined,
): Array<string> {
  return files === undefined
    ? []
    : [
        '',
        `## Files (${files.length})`,
        ...files.map(
          ({ path, additions, deletions }) =>
            `- ${path} (+${additions} -${deletions})`,
        ),
      ];
}

function commentsSection(notes: ReadonlyArray<Note>): Array<string> {
  return ['', `## Comments (${notes.length})`, ...notes.flatMap(renderNote)];
}

function renderNote(note: Note): Array<string> {
  const { discussion, position } = note;

  return [
    '',
    `### ${note.author?.username ?? 'unknown'} · ${note.createdAt}`,
    '',
    ...fieldLines([
      ['ID', lastSegment(note.id)],
      ['Thread', discussion === null ? undefined : lastSegment(discussion.id)],
      ['Location', noteLocation(position)],
      [
        'Resolved',
        discussion?.resolvable === true
          ? discussion.resolved
            ? 'yes'
            : 'no'
          : undefined,
      ],
      ['Internal', note.internal === true ? 'yes' : undefined],
      ['URL', note.url],
    ]),
    '',
    bodyText(note.body, 'No comment body.'),
  ];
}

/** A comment on a removed line has a place only in the old file. */
function noteLocation(position: Note['position']): string | undefined {
  if (position === null || position === undefined) return undefined;

  const [path, line] =
    position.newLine === null && position.oldLine !== null
      ? [position.oldPath, position.oldLine]
      : [position.newPath, position.newLine];

  if (path === null) return undefined;

  return line === null ? path : `${path}:${line}`;
}

/** The id inside a global id such as `gid://gitlab/Note/42`. */
function lastSegment(id: string): string {
  return id.slice(id.lastIndexOf('/') + 1);
}

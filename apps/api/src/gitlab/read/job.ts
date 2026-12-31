import { z } from 'zod';

import {
  primaryFailure,
  type WebAdapterOutcome,
} from '../../web/web-adapter-kit';
import { GITLAB_ORIGIN } from '../api/client';
import type { GitlabJobTarget } from '../api/url';
import { fieldLines, projectApi, type GitlabReadSession } from './session';

/** The failure is at the end of a log, so the end is what a read keeps. */
const LOG_TAIL_LINES = 400;

/** GitLab starts a line with an optional time and a two-digit stream code. */
const LINE_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z \d{2}[OE][+ ]?/u;

/** The invisible markers around a collapsible section of the log. The name and
 *  its options hold no colon, so a failed match stops before the next marker
 *  and a line full of open markers stays linear. */
const SECTION_MARKER =
  /section_(?:start|end):\d+:[\w.-]+(?:\[[\w=,.-]*\])?\r/gu;

/** What follows an escape character in a color or cursor sequence. */
const CSI_BODY = /^\[[0-?]*[ -/]*[@-~]/u;

/** REST refuses an anonymous job read, and GraphQL answers it. */
const JOB_QUERY = `query($project: ID!, $job: JobID!) {
  project(fullPath: $project) {
    job(id: $job) {
      name status allowFailure failureMessage refName
      stage { name } createdAt startedAt finishedAt
    }
  }
}`;

const jobSchema = z.object({
  project: z
    .object({
      job: z
        .object({
          name: z.string().nullable(),
          status: z.string().nullable(),
          allowFailure: z.boolean(),
          failureMessage: z.string().nullable(),
          refName: z.string().nullable(),
          stage: z.object({ name: z.string().nullable() }).nullable(),
          createdAt: z.string(),
          startedAt: z.string().nullable(),
          finishedAt: z.string().nullable(),
        })
        .nullable(),
    })
    .nullable(),
});

export async function readJob(
  target: GitlabJobTarget,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  const primary = await session.graphql(
    JOB_QUERY,
    {
      project: target.project,
      job: `gid://gitlab/Ci::Build/${target.job}`,
    },
    jobSchema,
  );

  if (primary.kind === 'failed') return primaryFailure(primary.failure);
  const job = primary.data.project?.job;

  // GraphQL answers 200 with null for a job that is absent or hidden.
  if (job === undefined || job === null) {
    return { kind: 'failed', failure: 'status' };
  }

  const log = await loadLog(target, session);

  return session.finish(
    [
      `# Job ${target.job}: ${job.name ?? 'unnamed'}`,
      '',
      ...fieldLines([
        ['Stage', job.stage?.name],
        ['Status', job.status?.toLowerCase()],
        ['Failure', job.failureMessage],
        ['Allowed to fail', job.allowFailure ? 'yes' : undefined],
        ['Ref', job.refName],
        ['Created', job.createdAt],
        ['Started', job.startedAt],
        ['Finished', job.finishedAt],
        ['URL', `${GITLAB_ORIGIN}/${target.project}/-/jobs/${target.job}`],
      ]),
      ...(log === undefined ? [] : logSection(log)),
    ].join('\n'),
  );
}

async function loadLog(
  target: GitlabJobTarget,
  session: GitlabReadSession,
): Promise<ReadonlyArray<string> | undefined> {
  if (session.client.token === undefined) {
    session.notes.push('log omitted: token required');

    return undefined;
  }

  const loaded = await session.text(
    `${projectApi(target.project)}/jobs/${target.job}/trace`,
  );

  if (loaded.kind === 'failed') {
    session.omit('log', loaded.failure);

    return undefined;
  }

  const text = loaded.value.trimEnd();
  const lines = text === '' ? [] : text.split(/\r?\n/u);

  if (lines.length > LOG_TAIL_LINES) {
    session.notes.push(
      `log truncated: the last ${LOG_TAIL_LINES} of ${lines.length} lines`,
    );
  }

  return lines.slice(-LOG_TAIL_LINES).map(cleanLogLine);
}

function cleanLogLine(line: string): string {
  return line
    .replace(LINE_TIMESTAMP, '')
    .replaceAll(SECTION_MARKER, '')
    .split('\u001b')
    .map((part, index) => (index === 0 ? part : part.replace(CSI_BODY, '')))
    .join('');
}

function logSection(lines: ReadonlyArray<string>): Array<string> {
  const content = lines.join('\n');
  let longest = 2;

  for (const [run] of content.matchAll(/`+/gu)) {
    longest = Math.max(longest, run.length);
  }

  const fence = '`'.repeat(longest + 1);

  return [
    '',
    `## Log (${lines.length} lines)`,
    '',
    `${fence}text`,
    content,
    fence,
  ];
}

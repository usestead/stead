import {
  codePointSafeCutIndex,
  neutralizeReservedDelimiters,
} from '@workspace/runtime-safety';

import { type AuthoredContextItemPart } from '../../chats/context-item';
import { createRenderedContextItem } from '../../chats/context-item-shared';
import { loadPackagedTemplate } from '../../prompts/template-engine';
import type { Change } from './classify';
import type { FailedCheck } from './snapshot';

/** The notice names at most this many failed checks and this many reviews and comments. */
const LISTED = 10;
const NAME_LIMIT = 100;

type CheckGroup = {
  head: string;
  checks: Array<{ name: string; conclusion: string }>;
  hasChecks: boolean;
  omitted: number;
  hasOmitted: boolean;
};

type NoticeView = {
  url: string;
  head: string;
  age: number;
  gap: { reason: string; start: string; end: string } | null;
  failures: Array<CheckGroup>;
  settlements: Array<CheckGroup & { rollup: string }>;
  items: Array<{ review: boolean; author: string; url: string }>;
  omittedItems: number;
  hasOmittedItems: boolean;
  conflict: boolean;
  merged: boolean;
  closed: boolean;
};

const renderNotice = loadPackagedTemplate<NoticeView>(
  __dirname,
  'pull-request-notice',
);

/** A GitHub name is untrusted: one line, at most 100 characters, delimiters neutralized. */
function safeName(value: string): string {
  const line = value.replaceAll(/\s+/g, ' ').trim();

  return neutralizeReservedDelimiters(
    line.slice(0, codePointSafeCutIndex(line, NAME_LIMIT)),
  );
}

function checkGroup(
  head: string,
  failed: ReadonlyArray<FailedCheck>,
  limit: number,
) {
  const omitted = Math.max(failed.length - limit, 0);

  return {
    head: safeName(head),
    checks: failed.slice(0, limit).map(({ name, conclusion }) => ({
      name: safeName(name),
      conclusion: safeName(conclusion),
    })),
    hasChecks: failed.length > 0,
    omitted,
    hasOmitted: omitted > 0,
  };
}

function activityView(changes: ReadonlyArray<Change>) {
  const activity = changes.flatMap((change) =>
    change.kind === 'activity' ? [change.item] : [],
  );

  return {
    items: activity.slice(0, LISTED).map((item) => ({
      review: item.kind === 'review',
      author: safeName(item.author),
      url: item.url,
    })),
    omittedItems: Math.max(activity.length - LISTED, 0),
    hasOmittedItems: activity.length > LISTED,
  };
}

/** The failure and settlement groups share one budget of listed checks. */
function ciView(changes: ReadonlyArray<Change>) {
  let remaining = LISTED;

  const group = (head: string, failed: ReadonlyArray<FailedCheck>) => {
    const view = checkGroup(head, failed, remaining);

    remaining -= view.checks.length;

    return view;
  };

  return {
    failures: changes.flatMap((change) =>
      change.kind === 'ci_failure' ? [group(change.head, change.checks)] : [],
    ),
    settlements: changes.flatMap((change) =>
      change.kind === 'ci_settled'
        ? [
            {
              ...group(change.head, change.checks),
              rollup: safeName(change.rollup),
            },
          ]
        : [],
    ),
  };
}

/** The notice of one pending batch, with its changes in the design's table order. */
export function createPullRequestNoticeItem(input: {
  readonly runId: string;
  readonly monitorId: string;
  readonly url: string;
  readonly head: string;
  readonly observedAt: Date;
  readonly now: Date;
  readonly changes: ReadonlyArray<Change>;
}): AuthoredContextItemPart {
  const { changes } = input;
  const gap = changes.findLast((change) => change.kind === 'gap');
  const closed = changes.find((change) => change.kind === 'closed');

  const view: NoticeView = {
    url: input.url,
    head: safeName(input.head),
    age: Math.max(
      Math.round((input.now.getTime() - input.observedAt.getTime()) / 1000),
      0,
    ),
    gap:
      gap === undefined
        ? null
        : { reason: gap.reason, start: gap.start, end: gap.end },
    ...ciView(changes),
    ...activityView(changes),
    conflict: changes.some((change) => change.kind === 'conflict'),
    merged: closed?.state === 'MERGED',
    closed: closed?.state === 'CLOSED',
  };

  return createRenderedContextItem({
    producer: 'monitor',
    form: 'notice',
    runId: input.runId,
    payload: { id: input.monitorId, locator: input.url },
    body: renderNotice(view),
  });
}

const renderAccess = loadPackagedTemplate<{
  url: string;
  lost: boolean;
  since: string;
}>(__dirname, 'pull-request-access');

/** The Run-less item for lost or restored access, stored alone in a host carrier. */
export function createPullRequestAccessItem(input: {
  readonly runId: string;
  readonly monitorId: string;
  readonly url: string;
  readonly access: 'lost' | 'restored';
  readonly since: Date;
}): AuthoredContextItemPart {
  return createRenderedContextItem({
    producer: 'monitor',
    form: 'notice',
    runId: input.runId,
    payload: { id: input.monitorId, locator: input.url, access: input.access },
    body: renderAccess({
      url: input.url,
      lost: input.access === 'lost',
      since: input.since.toISOString(),
    }),
  });
}

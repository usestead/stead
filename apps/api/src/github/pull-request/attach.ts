import type { Db } from '../../db/tenant-db.service';
import type { AttachMonitor } from '../../runs/monitor-source';
import type { ToolContext } from '../../tools/types';
import { createAddressAdmission } from '../../web/admission';
import type { createApiFetch } from '../../web/api-fetch';
import {
  GITHUB_API_ORIGIN,
  INSTALLATION_CREDENTIAL_KEY,
  createGithubClient,
} from '../api/client';
import { parseGithubUrl } from '../api/url';
import { allowsGithubMonitorSource } from './admission';
import { baselineCi } from './classify';
import { readFailedChecks, readPullRequest } from './queries';
import {
  isFailingRollup,
  toSnapshot,
  type PullRequestSnapshot,
} from './snapshot';
import {
  DEFAULT_MONITOR_SECONDS,
  GithubMonitorStore,
  MAX_MONITOR_SECONDS,
  type GithubMonitor,
} from './store';

export type AttachDeps = {
  readonly token: string | undefined;
  readonly userAgent: string;
  readonly createFetch: typeof createApiFetch;
  /** Starts the credential's poll chain in the arming transaction. */
  readonly wake: (tx: Db, monitor: GithubMonitor) => Promise<void>;
};

type Baseline =
  | {
      readonly kind: 'ok';
      readonly snapshot: PullRequestSnapshot;
      readonly nodeId: string;
      /** When the read started: activity after it may be missing from the baseline. */
      readonly readAt: Date;
    }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'failed' };

/**
 * Arms a monitor on one open pull request. Permission is checked for the
 * supplied URL before any request and for the canonical URL after the read.
 * The GitHub read runs outside the Chat lock, as Bash daemon I/O does, and
 * the arming transaction rechecks the cap and the duplicate under the lock.
 */
export const attachPullRequest = async (
  context: ToolContext,
  input: { readonly path: string; readonly durationSeconds?: number },
  deps: AttachDeps,
): ReturnType<AttachMonitor> => {
  const request = admitRequest(context, input, deps.token);

  if (request.status === 'error') return request;

  const baseline = await readBaseline(context, request, deps);

  if (baseline.kind !== 'ok') {
    return {
      status: 'error',
      type: baseline.kind === 'not_found' ? 'not_found' : 'unavailable',
    };
  }

  const { snapshot } = baseline;

  if (!allowsGithubMonitorSource(context, [snapshot.url]))
    return { status: 'error', type: 'permission_denied' };

  if (snapshot.state !== 'OPEN') return { status: 'error', type: 'pr_closed' };

  const armed = await armMonitor(context, request.seconds, baseline, deps);

  if (armed.state !== 'armed') return { status: 'error', type: armed.state };

  return {
    status: 'success',
    id: armed.monitor.id,
    source: armed.monitor.source,
    state: armed.monitor.state,
    expiresAt: armed.monitor.expiresAt.toISOString(),
    baseline: {
      state: snapshot.state,
      head: snapshot.head,
      ci: snapshot.ci.rollup,
      reviews: snapshot.reviews,
      comments: snapshot.comments,
    },
  };
};

/** Arms the monitor, schedules its observation, and wakes the poll chain in one owner transaction. */
function armMonitor(
  context: ToolContext,
  seconds: number,
  { snapshot, nodeId, readAt }: Extract<Baseline, { kind: 'ok' }>,
  deps: AttachDeps,
) {
  return context.ownerDb.run(async (tx) => {
    const result = await new GithubMonitorStore(tx).arm({
      scope: { chatId: context.chatId, ownerUserId: context.userId },
      credentialKey: INSTALLATION_CREDENTIAL_KEY,
      snapshot,
      nodeId,
      seconds,
      readAt,
      ci: baselineCi(snapshot),
    });

    if (result.state === 'armed') await deps.wake(tx, result.monitor);

    // A cancellation while the Chat lock was awaited rolls the arming back.
    context.abortSignal?.throwIfAborted();

    return result;
  });
}

type Request = {
  readonly status: 'ok';
  readonly target: { owner: string; repo: string; number: number };
  readonly token: string;
  readonly seconds: number;
};

/** Everything that is refused before any request leaves. */
function admitRequest(
  context: ToolContext,
  input: { readonly path: string; readonly durationSeconds?: number },
  token: string | undefined,
): Request | Extract<Awaited<ReturnType<AttachMonitor>>, { status: 'error' }> {
  const url = URL.parse(input.path);
  const target = url === null ? undefined : parseGithubUrl(url);
  const seconds = input.durationSeconds ?? DEFAULT_MONITOR_SECONDS;

  if (target?.kind !== 'pull') return { status: 'error', type: 'invalid_path' };

  if (
    !Number.isInteger(seconds) ||
    seconds < 1 ||
    seconds > MAX_MONITOR_SECONDS
  )
    return { status: 'error', type: 'invalid_duration' };

  if (!allowsGithubMonitorSource(context, [input.path]))
    return { status: 'error', type: 'permission_denied' };

  if (token === undefined)
    return { status: 'error', type: 'unavailable', reason: 'no_credential' };

  return { status: 'ok', target, token, seconds };
}

async function readBaseline(
  context: ToolContext,
  { target, token }: Request,
  deps: AttachDeps,
): Promise<Baseline> {
  const readAt = new Date();

  const session = deps.createFetch({
    origin: GITHUB_API_ORIGIN,
    userAgent: context.productUserAgent ?? deps.userAgent,
    // A monitor outlives its Run, so its addresses are judged in default mode.
    admitAddress: createAddressAdmission({
      permissionPolicy: context.permissionPolicy,
      onDerivedDecision: context.onDerivedDecision,
    }),
    signal: context.abortSignal,
    deadlineMs: context.timeoutMs,
  });

  try {
    const client = createGithubClient({
      fetch: session.fetch,
      credential: { key: INSTALLATION_CREDENTIAL_KEY, token },
    });

    const read = await readPullRequest(client, target);

    if (read.kind === 'partial') return { kind: 'failed' };

    if (read.kind !== 'ok') return read;

    const snapshot = toSnapshot(read.value, { now: new Date() });
    const ok = { kind: 'ok', snapshot, nodeId: read.value.id, readAt } as const;

    if (snapshot.state !== 'OPEN' || !isFailingRollup(snapshot.ci.rollup))
      return ok;

    const failed = await readFailedChecks(client, ok.nodeId, snapshot.head);

    return failed.kind === 'ok'
      ? { ...ok, snapshot: { ...snapshot, failedChecks: failed.value } }
      : { kind: 'failed' };
  } finally {
    session.dispose();
  }
}

/** The failures already on the head at start are reported, and so is a settled head. */

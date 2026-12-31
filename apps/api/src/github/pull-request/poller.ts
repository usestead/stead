import { and, eq, gt, isNull, lte, min, not, or, sql } from 'drizzle-orm';

import {
  githubPullRequestLeases as leases,
  githubPullRequestObservations as observations,
} from '../../db/schema';
import type { Db, TenantTransactionExecutor } from '../../db/tenant-db.service';
import type { Queue } from '../../queue/queue';
import type { ApiFetch } from '../../web/api-fetch';
import type { WebFetchFailure } from '../../web/web-adapters';
import { createGithubClient, type GithubClient } from '../api/client';
import { isRateLimit } from '../../web/rate-limit-backoff';
import { githubBackoff } from '../rate-limit/backoff';
import {
  readActivity,
  readFailedChecks,
  readPullRequestNodes,
  type GithubRead,
  type NodeRead,
} from './queries';
import { GITHUB_POLL_QUEUE } from './queues';
import {
  mergeItems,
  needsActivityRead,
  needsCiRead,
  snapshotSchema,
  toSnapshot,
  type PullRequestSnapshot,
} from './snapshot';
import { inSystemLane, writeObservation } from './store';

const NODES_PER_REQUEST = 100;
const ACTIVE_CADENCE_MS = 60_000;
const IDLE_CADENCE_MS = 300_000;
const ACTIVE_WINDOW_MS = 600_000;
const CLOSED_RETRY_MS = 3_600_000;

/** A successor never waits longer, so a pull request armed later is polled on time. */
const MAX_SUCCESSOR_WAIT_MS = 60_000;

const POLL_CRON = '* * * * *';

type PollQueue = Pick<
  Queue,
  'enqueue' | 'ensureQueue' | 'consume' | 'schedule'
>;

type Due = {
  readonly prNodeId: string;
  readonly previous: PullRequestSnapshot | undefined;
  readonly observedAt: Date | null;
  readonly failureSince: Date | null;
};

/** Why an observation produced no snapshot. */
export type PollFailure =
  | 'rate_limit'
  | 'credential'
  | 'access'
  | 'partial'
  | 'transient';

type Outcome =
  | { readonly kind: 'observed'; readonly snapshot: PullRequestSnapshot }
  | { readonly kind: 'failed'; readonly reason: PollFailure };

/**
 * One poll chain per credential (design D4). A run observes every leased pull
 * request that is due, in `nodes(ids:)` batches, writes the shared snapshots,
 * and sends its own successor. A keyed cron restarts a broken chain.
 */
export class GithubPullRequestPoller {
  constructor(
    private readonly database: TenantTransactionExecutor,
    private readonly queue: PollQueue,
    private readonly deps: {
      token(): string | undefined;
      /** A session to the API origin, under the instance `read` address rejects. */
      openSession(): ApiFetch;
    },
  ) {}

  async start(concurrency: number): Promise<void> {
    await this.queue.ensureQueue(GITHUB_POLL_QUEUE);

    await this.queue.consume(
      GITHUB_POLL_QUEUE,
      ({ credentialKey }) => this.poll(credentialKey),
      { pollingIntervalSeconds: 1, concurrency: Math.min(concurrency, 4) },
    );

    // The credential key is the only key until Owner Credentials exist (#2273).
    await this.queue.schedule(
      GITHUB_POLL_QUEUE,
      POLL_CRON,
      { credentialKey: 'installation' },
      { key: 'installation', singletonKey: 'installation' },
    );
  }

  /** Starts a poll for a credential in the transaction that leased a pull request. */
  async wake(tx: Db, credentialKey: string): Promise<void> {
    await this.queue.enqueue(
      GITHUB_POLL_QUEUE,
      { credentialKey },
      { tx, singletonKey: credentialKey },
    );
  }

  async poll(credentialKey: string): Promise<void> {
    const token = this.deps.token();

    if (token === undefined) return;

    // Taken before any read, so the next activity read covers every item
    // that arrives while this poll runs.
    const now = new Date();

    const due = await this.database.transaction((tx) =>
      inSystemLane(tx, () => this.selectDue(tx, credentialKey, now)),
    );

    const outcomes = due.length
      ? await this.observe(credentialKey, token, due)
      : new Map<string, Outcome>();

    const next = await this.database.transaction((tx) =>
      inSystemLane(tx, async () => {
        await this.record(
          tx,
          credentialKey,
          due.map((entry) => ({
            entry,
            outcome: outcomes.get(entry.prNodeId),
          })),
          now,
        );

        return this.cleanUp(tx, credentialKey, now);
      }),
    );

    if (next === undefined) return;

    const blocked = githubBackoff.blockedUntil(credentialKey) ?? 0;

    const startAfter = new Date(
      Math.max(
        Math.min(next.getTime(), now.getTime() + MAX_SUCCESSOR_WAIT_MS),
        blocked,
        now.getTime(),
      ),
    );

    await this.queue.enqueue(
      GITHUB_POLL_QUEUE,
      { credentialKey },
      { startAfter, singletonKey: credentialKey },
    );
  }

  /** The distinct leased pull requests that are unexpired and due, with their last snapshot. */
  private async selectDue(
    tx: Db,
    credentialKey: string,
    now: Date,
  ): Promise<Array<Due>> {
    const rows = await tx
      .selectDistinct({
        prNodeId: leases.prNodeId,
        snapshot: observations.snapshot,
        observedAt: observations.observedAt,
        failureSince: observations.failureSince,
      })
      .from(leases)
      .leftJoin(
        observations,
        and(
          eq(observations.credentialKey, leases.credentialKey),
          eq(observations.prNodeId, leases.prNodeId),
        ),
      )
      .where(
        and(
          eq(leases.credentialKey, credentialKey),
          gt(leases.expiresAt, now),
          isDue(now),
        ),
      );

    return rows.map((row) => ({
      prNodeId: row.prNodeId,
      previous:
        row.snapshot === null ? undefined : snapshotSchema.parse(row.snapshot),
      observedAt: row.observedAt,
      failureSince: row.failureSince,
    }));
  }

  private async observe(
    credentialKey: string,
    token: string,
    due: ReadonlyArray<Due>,
  ): Promise<Map<string, Outcome>> {
    const session = this.deps.openSession();
    const outcomes = new Map<string, Outcome>();

    try {
      const client = createGithubClient({
        fetch: session.fetch,
        credential: { key: credentialKey, token },
      });

      for (let start = 0; start < due.length; start += NODES_PER_REQUEST) {
        const chunk = due.slice(start, start + NODES_PER_REQUEST);

        const read = await readPullRequestNodes(
          client,
          chunk.map((entry) => entry.prNodeId),
        );

        for (const [index, entry] of chunk.entries()) {
          outcomes.set(
            entry.prNodeId,
            read.kind === 'ok'
              ? await this.observeNode(
                  client,
                  entry,
                  read.value[index] ?? { kind: 'transient' },
                )
              : { kind: 'failed', reason: failureReason(credentialKey, read) },
          );
        }
      }
    } finally {
      session.dispose();
    }

    return outcomes;
  }

  /** The targeted reads run only for the pull requests whose projection changed. */
  private async observeNode(
    client: GithubClient,
    entry: Due,
    node: NodeRead,
  ): Promise<Outcome> {
    if (node.kind !== 'ok')
      return {
        kind: 'failed',
        reason: node.kind === 'lost_access' ? 'access' : node.kind,
      };

    const now = new Date();

    const checked = await readChecks(client, entry, {
      kind: 'observed',
      snapshot: toSnapshot(node.projection, { previous: entry.previous, now }),
    });

    return checked.kind === 'observed'
      ? readActivityItems(client, entry, checked.snapshot, now)
      : checked;
  }

  /** Writes each outcome, newer observations only, and sets the next due time. */
  private async record(
    tx: Db,
    credentialKey: string,
    results: ReadonlyArray<{ entry: Due; outcome: Outcome | undefined }>,
    now: Date,
  ): Promise<void> {
    const blocked = githubBackoff.blockedUntil(credentialKey);

    for (const { entry, outcome } of results) {
      if (outcome?.kind === 'observed') {
        await writeObservation(tx, {
          credentialKey,
          prNodeId: entry.prNodeId,
          url: outcome.snapshot.url,
          snapshot: outcome.snapshot,
          observedAt: now,
          nextPollAt: nextPollAt(outcome.snapshot, now),
        });
      } else if (outcome?.kind === 'failed' && entry.previous !== undefined) {
        await tx
          .update(observations)
          .set({
            failureReason: outcome.reason,
            failureSince: entry.failureSince ?? now,
            nextPollAt: retryAt(outcome.reason, now, blocked),
          })
          .where(
            and(
              eq(observations.credentialKey, credentialKey),
              eq(observations.prNodeId, entry.prNodeId),
            ),
          );
      }
    }
  }

  /**
   * Deletes the expired leases and then the rows that no lease needs. Returns
   * the time the earliest remaining pull request is due, or undefined when no
   * lease remains and the chain can end.
   */
  private async cleanUp(
    tx: Db,
    credentialKey: string,
    now: Date,
  ): Promise<Date | undefined> {
    await tx
      .delete(leases)
      .where(
        and(
          eq(leases.credentialKey, credentialKey),
          lte(leases.expiresAt, now),
        ),
      );

    await tx
      .delete(observations)
      .where(
        and(
          eq(observations.credentialKey, credentialKey),
          not(
            sql`exists (select 1 from ${leases} where ${leases.credentialKey} = ${observations.credentialKey} and ${leases.prNodeId} = ${observations.prNodeId})`,
          ),
        ),
      );

    return earliestDue(tx, credentialKey, now);
  }
}

/**
 * The earliest time a poll has work: the next poll of an open pull request,
 * or the first lease expiry, which a merged or closed one waits for. Undefined
 * when no lease remains.
 */
async function earliestDue(
  tx: Db,
  credentialKey: string,
  now: Date,
): Promise<Date | undefined> {
  const [row] = await tx
    .select({
      leased: sql<number>`count(distinct ${leases.prNodeId})::int`,
      next: sql<
        string | null
      >`min(${observations.nextPollAt}) filter (where ${observations.snapshot}->>'state' = 'OPEN')`,
      expiry: min(leases.expiresAt),
      missing: sql<number>`count(distinct ${leases.prNodeId}) filter (where ${observations.prNodeId} is null)::int`,
    })
    .from(leases)
    .leftJoin(
      observations,
      and(
        eq(observations.credentialKey, leases.credentialKey),
        eq(observations.prNodeId, leases.prNodeId),
      ),
    )
    .where(eq(leases.credentialKey, credentialKey));

  if (row.leased === 0 || row.expiry === null) return undefined;

  if (row.missing > 0) return now;

  const expiry = new Date(row.expiry);

  return row.next === null || expiry.getTime() < new Date(row.next).getTime()
    ? expiry
    : new Date(row.next);
}

/** Reads the failed checks when the CI block changed. */
async function readChecks(
  client: GithubClient,
  { prNodeId, previous }: Due,
  outcome: Extract<Outcome, { kind: 'observed' }>,
): Promise<Outcome> {
  const { snapshot } = outcome;

  if (!needsCiRead(previous, snapshot)) return outcome;

  const failed = await readFailedChecks(client, prNodeId, snapshot.head);

  if (failed.kind !== 'ok')
    return {
      kind: 'failed',
      reason: failureReason(client.credential.key, failed),
    };

  return {
    kind: 'observed',
    snapshot: { ...snapshot, failedChecks: failed.value },
  };
}

/**
 * Reads the reviews and comments since the last observation when a count
 * moved, or when the stored snapshot itself changed after its coverage began,
 * as a baseline does when activity is posted while a monitor arms.
 */
async function readActivityItems(
  client: GithubClient,
  { prNodeId, previous, observedAt }: Due,
  snapshot: PullRequestSnapshot,
  now: Date,
): Promise<Outcome> {
  if (
    observedAt === null ||
    !(
      needsActivityRead(previous, snapshot) ||
      changedSince(previous, observedAt)
    )
  )
    return { kind: 'observed', snapshot };

  const read = await Promise.all([
    readActivity(client, prNodeId, 'review', observedAt),
    readActivity(client, prNodeId, 'comment', observedAt),
  ]);

  const failure = read.find((result) => result.kind !== 'ok');

  if (failure !== undefined)
    return {
      kind: 'failed',
      reason: failureReason(client.credential.key, failure),
    };

  return {
    kind: 'observed',
    snapshot: {
      ...snapshot,
      items: mergeItems(
        snapshot.items,
        read.flatMap((result) => (result.kind === 'ok' ? result.value : [])),
        now,
      ),
    },
  };
}

const changedSince = (
  previous: PullRequestSnapshot | undefined,
  observedAt: Date,
): boolean =>
  previous !== undefined &&
  new Date(previous.updatedAt).getTime() >= observedAt.getTime();

/** The poll interval of an open pull request (design D5). */
export function cadenceMs(snapshot: PullRequestSnapshot, now: Date): number {
  const active =
    snapshot.ci.pending > 0 ||
    now.getTime() - new Date(snapshot.changedAt).getTime() < ACTIVE_WINDOW_MS;

  return active ? ACTIVE_CADENCE_MS : IDLE_CADENCE_MS;
}

function nextPollAt(snapshot: PullRequestSnapshot, now: Date): Date {
  return new Date(
    now.getTime() +
      (snapshot.state === 'OPEN' ? cadenceMs(snapshot, now) : CLOSED_RETRY_MS),
  );
}

function retryAt(
  reason: PollFailure,
  now: Date,
  blocked: number | undefined,
): Date {
  if (reason === 'rate_limit' && blocked !== undefined)
    return new Date(blocked);

  return new Date(
    now.getTime() + (reason === 'access' ? IDLE_CADENCE_MS : ACTIVE_CADENCE_MS),
  );
}

/** A refused request means the credential is waiting, rejected, or the call failed. */
function failureReason(
  credentialKey: string,
  read: Extract<
    GithubRead<unknown>,
    { kind: 'failed' | 'not_found' | 'partial' }
  >,
): PollFailure {
  if (read.kind === 'not_found') return 'access';

  if (read.kind === 'partial') return 'partial';

  // A limit whose wait has already ended is still a limit.
  if (
    githubBackoff.blockedUntil(credentialKey) !== undefined ||
    isRateLimit(read.failure)
  )
    return 'rate_limit';

  const status = read.failure.httpStatus;

  // A 403 that was a rate limit returned above; any other 403 or 404 is lost access.
  if (status === 403 || status === 404) return 'access';

  return isCredentialFailure(read.failure) ? 'credential' : 'transient';
}

function isCredentialFailure(failure: WebFetchFailure): boolean {
  return failure.httpStatus === 401;
}

/** A merged or closed pull request is never observed again. */
function isDue(now: Date) {
  return or(
    isNull(observations.nextPollAt),
    and(
      lte(observations.nextPollAt, now),
      sql`${observations.snapshot}->>'state' = 'OPEN'`,
    ),
  );
}

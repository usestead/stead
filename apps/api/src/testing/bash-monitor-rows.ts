import { eq, inArray } from 'drizzle-orm';

import { bashMonitorCursors, monitors, type BashMonitor } from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import { BashMonitorStore } from '../jobs/bash-registry/bash-monitor-store';
import { formatJobLocator } from '../jobs/job-locator';

type CursorFields = Partial<
  Pick<
    BashMonitor,
    | 'stdoutBaseline'
    | 'stderrBaseline'
    | 'stdoutObserved'
    | 'stderrObserved'
    | 'stdoutReported'
    | 'stderrReported'
    | 'stdoutTruncated'
    | 'stderrTruncated'
  >
>;

export type BashMonitorSeed = CursorFields & {
  readonly jobId: string;
  readonly chatId: string;
  readonly ownerUserId: string;
  readonly state: BashMonitor['state'];
  readonly expiresAt: Date;
} & Partial<
    Pick<
      BashMonitor,
      'id' | 'createdAt' | 'observedAt' | 'observeAt' | 'batchId' | 'eligibleAt'
    >
  >;

function split(seed: Partial<BashMonitorSeed>) {
  const {
    // The job id names the source and its cursors, not a common column.
    jobId: _jobId,
    stdoutBaseline,
    stderrBaseline,
    stdoutObserved,
    stderrObserved,
    stdoutReported,
    stderrReported,
    stdoutTruncated,
    stderrTruncated,
    ...common
  } = seed;

  const cursor = {
    stdoutBaseline,
    stderrBaseline,
    stdoutObserved,
    stderrObserved,
    stdoutReported,
    stderrReported,
    stdoutTruncated,
    stderrTruncated,
  };

  return { cursor, common };
}

/** Seeds Bash monitors as flat rows: the common row plus its cursors. */
export async function insertBashMonitors(
  tx: Db,
  seeds: BashMonitorSeed | ReadonlyArray<BashMonitorSeed>,
): Promise<Array<BashMonitor>> {
  const inserted: Array<string> = [];

  const list: ReadonlyArray<BashMonitorSeed> =
    'jobId' in seeds ? [seeds] : seeds;

  for (const seed of list) {
    const { cursor, common } = split(seed);

    const [row] = await tx
      .insert(monitors)
      .values({
        ...common,
        chatId: seed.chatId,
        ownerUserId: seed.ownerUserId,
        state: seed.state,
        expiresAt: seed.expiresAt,
        sourceKind: 'bash',
        source: formatJobLocator('bash', 1),
        sourceKey: seed.jobId,
      })
      .returning({ id: monitors.id });

    await tx.insert(bashMonitorCursors).values({
      ...cursor,
      monitorId: row.id,
      chatId: seed.chatId,
      ownerUserId: seed.ownerUserId,
      jobId: seed.jobId,
    });
    inserted.push(row.id);
  }

  return selectBashMonitors(tx, inserted);
}

/** Changes flat fields of the monitors named by id, or by job id. */
export async function updateBashMonitors(
  tx: Db,
  target: { readonly id: string } | { readonly jobId: string },
  change: Partial<BashMonitorSeed>,
): Promise<void> {
  const ids =
    'id' in target
      ? [target.id]
      : (
          await tx
            .select({ id: bashMonitorCursors.monitorId })
            .from(bashMonitorCursors)
            .where(eq(bashMonitorCursors.jobId, target.jobId))
        ).map(({ id }) => id);

  const { cursor, common: monitorChange } = split(change);

  if (Object.values(monitorChange).some((value) => value !== undefined))
    await tx
      .update(monitors)
      .set(monitorChange)
      .where(inArray(monitors.id, ids));

  if (Object.values(cursor).some((value) => value !== undefined))
    await tx
      .update(bashMonitorCursors)
      .set(cursor)
      .where(inArray(bashMonitorCursors.monitorId, ids));
}

export function selectBashMonitors(
  tx: Db,
  ids: ReadonlyArray<string>,
): Promise<Array<BashMonitor>> {
  return new BashMonitorStore(tx).byIds([...ids]);
}

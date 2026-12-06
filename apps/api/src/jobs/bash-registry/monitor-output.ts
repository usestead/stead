import { type Job } from '@workspace/machine-protocol';

import { ChatsRepository } from '../../chats/chats-repository';
import { ChatDeliveriesRepository } from '../../chats/chat-deliveries.repository';
import { type ChatJob } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { type JobNoticeRunService } from '../../runs/job-notice-run.service';
import { ChatJobsRepository } from '../chat-jobs.repository';
import { signalJobNotice } from './job-notices';

const MAX_NOTICES = 32;

/** Called under the Chat lock, before settlement or on a live Machine update. */
export async function recordMonitorOutput(
  tx: Db,
  noticeRuns: Pick<JobNoticeRunService, 'startOnSettlement'>,
  job: ChatJob,
  snapshot: Pick<Job, 'stdout' | 'stderr'>,
): Promise<void> {
  const jobs = new ChatJobsRepository(tx);
  const current = await jobs.findById(job.chatId, job.ownerUserId, job.id);
  const cursor = current?.settings.monitor;

  if (
    current?.state !== 'running' ||
    cursor === undefined ||
    cursor.notices >= MAX_NOTICES
  )
    return;

  const stdout = positiveDelta(snapshot.stdout?.bytes, cursor.stdout);
  const stderr = positiveDelta(snapshot.stderr?.bytes, cursor.stderr);

  if (stdout === 0n && stderr === 0n) return;

  const notices = cursor.notices + 1;
  await jobs.updateMonitor(current, {
    ...cursor,
    stdout: (BigInt(cursor.stdout) + stdout).toString(),
    stderr: (BigInt(cursor.stderr) + stderr).toString(),
    notices,
  });
  await new ChatDeliveriesRepository(tx).insertJobOutputNotice(current, {
    stdout: stdout.toString(),
    stderr: stderr.toString(),
    notices,
    settings: cursor.settings,
  });
  await signalJobNotice(tx, current);
  await noticeRuns.startOnSettlement(tx, current, 'output');
}

function positiveDelta(total: bigint | undefined, previous: string): bigint {
  const offset = BigInt(previous);

  return total !== undefined && total > offset ? total - offset : 0n;
}

export async function observeMonitorOutput(
  tx: Db,
  noticeRuns: Pick<JobNoticeRunService, 'startOnSettlement'>,
  job: ChatJob,
  snapshot: Job,
): Promise<void> {
  const chat = await new ChatsRepository(tx).lock(job.chatId, job.ownerUserId);

  if (chat?.archivedAt === null)
    await recordMonitorOutput(tx, noticeRuns, job, snapshot);
}

import { Inject, Injectable } from '@nestjs/common';
import { JobState, type Job } from '@workspace/machine-protocol';
import { type ManagedOutput } from './bash-contract';
import { type ChatJob } from '../db/schema';
import { type InstanceConfigReader } from '../instance-config/instance-config.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { JobNoticeRunService } from '../runs/job-notice-run.service';
import { RunWaitService } from '../runs/run-wait.service';
import { TenantDbService, type TenantRunner } from '../db/tenant-db.service';
import { type JobSettlement } from './chat-jobs.repository';
import { settleBashJob } from './bash-registry/bash-job-store';
import {
  observeMonitorOutput,
  recordMonitorOutput,
} from './bash-registry/monitor-output';
import { lostCause } from './bash-registry/bash-job-registry-shared';

@Injectable()
export class BashJobRegistryRunStageService {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(InstanceConfigService)
    private readonly config: InstanceConfigReader,
    @Inject(JobNoticeRunService)
    private readonly noticeRuns: Pick<JobNoticeRunService, 'startOnSettlement'>,
    @Inject(RunWaitService)
    private readonly runWait: Pick<RunWaitService, 'wakeForChatInTransaction'>,
  ) {}

  observeOutput(row: ChatJob, job: Job): Promise<void> {
    return this.tenantDb.runAs(row.ownerUserId, (tx) =>
      observeMonitorOutput(tx, this.noticeRuns, row, job),
    );
  }

  async settle(
    row: ChatJob,
    job: Job,
    output: ManagedOutput | null,
    backgrounded: boolean,
  ): Promise<void> {
    const settled = settlementWithOutputAvailability(
      settlementForJob(job, row, {
        stdout: job.stdout?.truncated === true,
        stderr: job.stderr?.truncated === true,
      }),
      output === null,
    );

    await settleBashJob(
      this.tenantDb,
      row,
      { output, settlement: settled },
      {
        maxBytes: this.config.config.tools.artifacts.maxBytes,
        hostFiles: false,
        backgrounded,
        noticeRuns: this.noticeRuns,
        wake: this.runWait,
        ...(job.state !== JobState.LOST && {
          recordFinalOutput: (tx) =>
            recordMonitorOutput(tx, this.noticeRuns, row, job),
        }),
      },
    );
  }
}

function settlementWithOutputAvailability(
  settlement: JobSettlement,
  outputUnavailable: boolean,
): JobSettlement {
  return outputUnavailable
    ? {
        ...settlement,
        result: { ...settlement.result, outputUnavailable: true },
      }
    : settlement;
}

function settlementForJob(
  job: Job,
  row: ChatJob,
  truncatedStreams: { stdout: boolean; stderr: boolean },
): JobSettlement {
  if (job.state === JobState.LOST)
    return {
      state: 'lost',
      result: { outcomeUnknown: true, cause: lostCause(job.lostCause) },
    };

  if (job.state === JobState.TIMED_OUT)
    return {
      state: 'timed_out',
      result: {
        exitCode: job.exitCode ?? null,
        signal: job.signal ?? null,
        truncated: truncatedStreams,
      },
    };

  if (job.state === JobState.CANCELLED)
    return {
      state: 'cancelled',
      stoppedBy: row.stopRequestedBy ?? 'assistant',
      result: { exitCode: job.exitCode ?? null, signal: job.signal ?? null },
    };

  return {
    state: job.state === JobState.SUCCEEDED ? 'succeeded' : 'failed',
    result: {
      exitCode: job.exitCode ?? null,
      signal: job.signal ?? null,
      truncated: truncatedStreams,
    },
  };
}

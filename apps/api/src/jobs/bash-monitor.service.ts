import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import {
  WorkerProfileService,
  type WorkerConcurrencyResolver,
} from '../instance-config/worker-profile.service';
import type { BashMonitorJob } from '../queue/generated/queue-protocol';
import { QUEUE, type QueueConsumer } from '../queue/queue';
import { MonitorRunService } from '../runs/monitor-run.service';
import {
  BashMonitorObserver,
  BASH_MONITOR_QUEUE,
} from './bash-monitor-observer.service';

@Injectable()
export class BashMonitorService implements OnApplicationBootstrap {
  @Inject(WorkerProfileService)
  private readonly profile!: WorkerConcurrencyResolver;

  constructor(
    @Inject(QUEUE)
    private readonly queue: QueueConsumer,
    @Inject(BashMonitorObserver)
    private readonly observer: Pick<BashMonitorObserver, 'observe' | 'expire'>,
    @Inject(MonitorRunService)
    private readonly runs: Pick<MonitorRunService, 'tryIdle'>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const concurrency = this.profile.concurrencyFor('runs');

    if (concurrency === null) return;

    await this.queue.ensureQueue(BASH_MONITOR_QUEUE);
    await this.queue.consume(
      BASH_MONITOR_QUEUE,
      (pointer) => this.handle(pointer),
      {
        pollingIntervalSeconds: 0.5,
        concurrency: Math.min(concurrency, 16),
      },
    );
  }

  async handle(pointer: BashMonitorJob): Promise<void> {
    switch (pointer.kind) {
      case 'expire':
        return this.observer.expire(pointer);
      case 'observe':
        return this.observer.observe(pointer);
      case 'deliver':
        return this.runs.tryIdle(pointer, {
          monitorId: pointer.id,
          due: pointer.due,
        });
    }
  }
}

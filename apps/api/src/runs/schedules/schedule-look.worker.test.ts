import { Logger } from '@nestjs/common';

import type { Db } from '../../db/tenant-db.service';
import { asDouble } from '../../testing/support';
import { SCHEDULES_LOOK_QUEUE } from '../run-queues';
import { ScheduleLookWorker } from './schedule-look.worker';

type Row = { schedule_id: string; schedule_owner_user_id: string };

function setup({
  rows = [],
  concurrency = 4,
}: { rows?: Array<Row> | Error; concurrency?: number | null } = {}) {
  let tick: (() => Promise<void>) | undefined;

  const queue = {
    ensureQueue: vi.fn().mockResolvedValue(undefined),
    consume: vi.fn(
      (_queue: typeof SCHEDULES_LOOK_QUEUE, handler: () => Promise<void>) => {
        tick = handler;

        return Promise.resolve('consumer');
      },
    ),
    schedule: vi.fn().mockResolvedValue(undefined),
  };

  const fire = vi.fn().mockResolvedValue(undefined);

  const execute = vi.fn(() =>
    rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows),
  );

  const log = vi
    .spyOn(Logger.prototype, 'error')
    .mockImplementation(() => undefined);

  const worker = new ScheduleLookWorker(
    queue,
    { concurrencyFor: () => concurrency },
    { runAsPublic: (work) => work(asDouble<Db>({ execute })) },
    { fire },
  );

  return { queue, fire, execute, log, worker, tick: () => tick?.() };
}

const row = (n: number): Row => ({
  schedule_id: `s${n}`,
  schedule_owner_user_id: `o${n}`,
});

afterEach(() => vi.restoreAllMocks());

describe('ScheduleLookWorker', () => {
  it('looks at its start and then each minute, on a process that executes Runs', async () => {
    const t = setup({ rows: [row(1)] });
    await t.worker.onApplicationBootstrap();

    expect(t.queue.ensureQueue).toHaveBeenCalledWith(SCHEDULES_LOOK_QUEUE);
    expect(t.queue.schedule).toHaveBeenCalledWith(
      SCHEDULES_LOOK_QUEUE,
      '* * * * *',
    );
    await vi.waitFor(() => {
      expect(t.fire).toHaveBeenCalledOnce();
    });

    await t.tick();
    expect(t.fire).toHaveBeenCalledTimes(2);
  });

  it('does not hold back the start for a slow look', async () => {
    const t = setup({ rows: [row(1)] });
    t.fire.mockReturnValue(new Promise(() => undefined));
    await expect(t.worker.onApplicationBootstrap()).resolves.toBeUndefined();
    await vi.waitFor(() => {
      expect(t.fire).toHaveBeenCalledOnce();
    });
  });

  it('registers nothing on a process without Runs', async () => {
    const t = setup({ concurrency: null });
    await t.worker.onApplicationBootstrap();
    expect(t.queue.ensureQueue).not.toHaveBeenCalled();
    expect(t.queue.schedule).not.toHaveBeenCalled();
    expect(t.queue.consume).not.toHaveBeenCalled();
    expect(t.execute).not.toHaveBeenCalled();
  });

  it('fires each schedule as its owner, and one failure stops no other', async () => {
    const t = setup({ rows: [row(1), row(2)] });
    t.fire.mockRejectedValueOnce(new Error('holds the instruction'));
    await t.worker.look();

    expect(t.fire.mock.calls).toEqual([
      [{ scheduleId: 's1', ownerUserId: 'o1' }],
      [{ scheduleId: 's2', ownerUserId: 'o2' }],
    ]);
    expect(t.log.mock.calls).toEqual([
      ['Could not start the Run of schedule s1: Error'],
    ]);
  });

  it('reports a look that fails, with the command that provisions it', async () => {
    const t = setup({ rows: new Error('denied') });
    await t.worker.look();
    expect(t.fire).not.toHaveBeenCalled();
    expect(t.log.mock.calls).toEqual([
      [
        'Cannot look for due schedules: Error. Run pnpm db:provision-rls if the database is not provisioned.',
      ],
    ]);
  });
});

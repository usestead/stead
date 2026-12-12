import { drizzle } from 'drizzle-orm/postgres-js';

import type { BashMonitor, ChatDelivery, ChatJob } from '../../db/schema';
import type { Db } from '../../db/tenant-db.service';
import { asDouble } from '../../testing/support';
import type { BashMonitorObserver } from '../bash-monitor-observer.service';
import { bashMonitorEnd } from './bash-monitor-end';
import { BashMonitorSource } from './bash-monitor-source';
import { BashMonitorStore } from './bash-monitor-store';

const tx: Db = drizzle.mock();
const scope = { chatId: 'chat-1', ownerUserId: 'user-1' };
const now = new Date('2026-12-01T10:00:00.000Z');
const expiresAt = new Date('2026-12-01T11:00:00.000Z');
const RUN_ID = '0198a1c2-0000-7000-8000-000000000001';
const item = asDouble<ChatDelivery>({ id: 'delivery-1' });

const job = asDouble<ChatJob>({
  id: 'job-1',
  kind: 'bash',
  seq: 3,
  daemonInstanceId: 'daemon-1',
  daemonJobId: 'djob-1',
});

function monitorRow(overrides: Partial<BashMonitor> = {}) {
  return asDouble<BashMonitor>({
    id: 'monitor-1',
    eligibleAt: now,
    expiresAt,
    stdoutReported: 0,
    stderrReported: 0,
    stdoutObserved: 0,
    stderrObserved: 0,
    stdoutTruncated: false,
    stderrTruncated: false,
    ...overrides,
  });
}

type Observer = Pick<
  BashMonitorObserver,
  | 'allowsSource'
  | 'arrange'
  | 'allowedBatches'
  | 'readExcerpt'
  | 'schedule'
  | 'enqueueBatch'
>;

function setup(row: BashMonitor = monitorRow()) {
  const observer = {
    allowsSource: vi.fn(),
    arrange: vi.fn(),
    allowedBatches: vi.fn().mockResolvedValue([{ row, job, item }]),
    readExcerpt: vi.fn(),
    schedule: vi.fn().mockResolvedValue(undefined),
    enqueueBatch: vi.fn().mockResolvedValue(undefined),
  };

  const source = new BashMonitorSource(asDouble<Observer>(observer));

  return { source, observer, row };
}

async function firstBatch(source: BashMonitorSource) {
  const [batch] = await source.batches(tx, scope, now);

  if (batch === undefined) throw new Error('expected one batch');

  return batch;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BashMonitorSource identity', () => {
  it('owns the bash kind and claims only job locators', () => {
    const { source } = setup();

    expect(source.kind).toBe('bash');
    expect(source.claims('job://bash-1')).toBe(true);
    expect(source.claims('JOB://bash-1')).toBe(true);
    expect(source.claims('artifact://bash-1')).toBe(false);
    expect(source.claims('/tmp/job://x')).toBe(false);
  });

  it('hands an ended monitor to the shared Bash end hook', async () => {
    const hook = vi.spyOn(bashMonitorEnd, 'end');

    const ended = [
      { id: 'monitor-1', sourceKind: 'bash' as const, chatId: 'c' },
    ];

    await setup().source.end(tx, ended);
    expect(hook).toHaveBeenCalledExactlyOnceWith(tx, ended);
  });
});

describe('BashMonitorSource.batches', () => {
  it('describes each allowed batch by its job locator and revision', async () => {
    const { source, observer } = setup(
      monitorRow({
        stdoutReported: 4,
        stderrReported: 9,
        stderrTruncated: true,
      }),
    );

    const selection = { includeUnready: true };
    const [batch] = await source.batches(tx, scope, now, selection);

    expect(observer.allowedBatches).toHaveBeenCalledWith(
      tx,
      scope,
      now,
      selection,
    );
    expect(batch).toMatchObject({
      monitorId: 'monitor-1',
      source: 'job://bash-3',
      delivery: item,
      eligibleAt: now,
      revision: JSON.stringify([4, 9, false, true, 'daemon-1', 'djob-1']),
    });
  });

  it('refuses a pending batch that has no eligibility time', async () => {
    const { source } = setup(monitorRow({ eligibleAt: null }));

    await expect(source.batches(tx, scope, now)).rejects.toThrow(
      'Pending Bash monitor batch has no eligibility time',
    );
  });

  it.each([
    ['before expiry', new Date('2026-12-01T10:59:59.999Z'), true],
    ['at expiry', expiresAt, false],
    ['after expiry', new Date('2026-12-01T11:00:00.001Z'), false],
  ])(
    'schedules a delivery retry %s only when it is earlier',
    async (_n, due, scheduled) => {
      const { source, observer, row } = setup();
      const batch = await firstBatch(source);

      await batch.retry(tx, due);

      if (scheduled)
        expect(observer.schedule).toHaveBeenCalledExactlyOnceWith(
          tx,
          row,
          'deliver',
          due,
        );
      else expect(observer.schedule).not.toHaveBeenCalled();
    },
  );
});

describe('BashMonitorSource batch preparation', () => {
  const excerpt = (text: string, reportedThrough: number, omitted = false) => ({
    text,
    reportedThrough,
    omitted,
    unavailable: false,
  });

  it('reads only streams that grew, from where each last reported', async () => {
    const { source, observer } = setup(
      monitorRow({
        stdoutReported: 2,
        stdoutObserved: 10,
        stderrReported: 5,
        stderrObserved: 5,
      }),
    );

    observer.readExcerpt.mockResolvedValue(excerpt('out-text', 10));

    const prepared = await (await firstBatch(source)).prepare(RUN_ID);

    expect(observer.readExcerpt).toHaveBeenCalledExactlyOnceWith(job, {
      stream: 'stdout',
      start: 2,
      end: 10,
    });
    expect(prepared.item.data).toMatchObject({
      runId: RUN_ID,
      payload: { id: 'monitor-1', locator: 'job://bash-3' },
    });
    expect(JSON.stringify(prepared.item)).toContain('job://bash-3/stdout');
    expect(JSON.stringify(prepared.item)).toContain('out-text');
    expect(JSON.stringify(prepared.item)).not.toContain('job://bash-3/stderr');
  });

  it('reads both streams with their own bounds and truncation flags', async () => {
    const { source, observer } = setup(
      monitorRow({
        stdoutObserved: 3,
        stderrObserved: 7,
        stderrTruncated: true,
      }),
    );

    observer.readExcerpt.mockImplementation(
      (_job: ChatJob, range: { stream: string; end: number }) =>
        Promise.resolve(excerpt(`${range.stream}-text`, range.end)),
    );

    const prepared = await (await firstBatch(source)).prepare(RUN_ID);
    const rendered = JSON.stringify(prepared.item);

    expect(observer.readExcerpt).toHaveBeenCalledTimes(2);
    expect(rendered).toContain('job://bash-3/stdout');
    expect(rendered).toContain('job://bash-3/stderr');
    expect(rendered).toContain('stdout-text');
    expect(rendered).toContain('stderr-text');
  });

  it.each([
    [
      'nothing new was reported',
      { reportedThrough: 0, omitted: false },
      {},
      false,
    ],
    ['bytes were omitted', { reportedThrough: 0, omitted: true }, {}, true],
    [
      'the stream was truncated',
      { reportedThrough: 0, omitted: false },
      { stdoutTruncated: true },
      true,
    ],
    ['bytes were reported', { reportedThrough: 4, omitted: false }, {}, true],
  ])(
    'reports a stream when %s only if it carries news',
    async (_n, read, flags, shown) => {
      const { source, observer } = setup(
        monitorRow({ stdoutObserved: 4, ...flags }),
      );

      observer.readExcerpt.mockResolvedValue({
        text: 'marker-text',
        unavailable: false,
        ...read,
      });

      const prepared = await (await firstBatch(source)).prepare(RUN_ID);

      expect(
        JSON.stringify(prepared.item).includes('job://bash-3/stdout'),
      ).toBe(shown);
    },
  );

  it('takes the truncation flag of the stream it reports', async () => {
    const stderrOnly = setup(
      monitorRow({
        stderrReported: 2,
        stderrObserved: 4,
        stderrTruncated: true,
      }),
    );

    stderrOnly.observer.readExcerpt.mockResolvedValue(excerpt('e', 2));

    const shown = await (await firstBatch(stderrOnly.source)).prepare(RUN_ID);

    expect(JSON.stringify(shown.item)).toContain('job://bash-3/stderr');

    const stdoutFlagged = setup(
      monitorRow({
        stderrReported: 2,
        stderrObserved: 4,
        stdoutTruncated: true,
      }),
    );

    stdoutFlagged.observer.readExcerpt.mockResolvedValue(excerpt('e', 2));

    const hidden = await (
      await firstBatch(stdoutFlagged.source)
    ).prepare(RUN_ID);

    expect(JSON.stringify(hidden.item)).not.toContain('job://bash-3/stderr');
  });

  it('advances past what it reported and queues the remainder', async () => {
    const { source, observer, row } = setup(
      monitorRow({ stdoutObserved: 6, stderrReported: 1, stderrObserved: 1 }),
    );

    observer.readExcerpt.mockResolvedValue(excerpt('x', 5));

    const remaining = asDouble<BashMonitor>({ id: 'monitor-1' });

    const advance = vi
      .spyOn(BashMonitorStore.prototype, 'advanceBatch')
      .mockResolvedValue(remaining);

    const prepared = await (await firstBatch(source)).prepare(RUN_ID);

    await prepared.advance(tx);
    expect(advance).toHaveBeenCalledExactlyOnceWith(row, {
      stdout: 5,
      stderr: 1,
    });
    expect(observer.enqueueBatch).toHaveBeenCalledExactlyOnceWith(
      tx,
      remaining,
    );
  });

  it('queues nothing when no batch remains', async () => {
    const { source, observer } = setup(monitorRow({ stdoutObserved: 1 }));

    observer.readExcerpt.mockResolvedValue(excerpt('x', 1));
    vi.spyOn(BashMonitorStore.prototype, 'advanceBatch').mockResolvedValue(
      undefined,
    );

    const prepared = await (await firstBatch(source)).prepare(RUN_ID);

    await prepared.advance(tx);
    expect(observer.enqueueBatch).not.toHaveBeenCalled();
  });
});

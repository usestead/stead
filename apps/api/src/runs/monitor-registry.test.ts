import { drizzle } from 'drizzle-orm/postgres-js';

import type { Monitor } from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import type { ToolContext } from '../tools/types';
import { MonitorRegistry } from './monitor-registry';
import type { MonitorBatch, MonitorSource } from './monitor-source';
import { MonitorStore, type EndedMonitor } from './monitor-store';

const tx: Db = drizzle.mock();
const scope = { chatId: 'chat-1', ownerUserId: 'user-1' };
const now = new Date('2026-12-01T10:00:00.000Z');

const context = asDouble<ToolContext>({});

function source(kind: 'bash', prefix: string) {
  const attach = vi
    .fn<MonitorSource['attach']>()
    .mockResolvedValue({ status: 'error', type: 'not_found' });

  return asDouble<MonitorSource>({
    kind,
    claims: (path: string) => path.startsWith(prefix),
    attach,
  });
}

describe('MonitorRegistry.attach', () => {
  it('routes a job locator to the Bash source', async () => {
    const bash = source('bash', 'job://');

    await expect(
      new MonitorRegistry([bash]).attach(context, { path: 'job://bash-1' }),
    ).resolves.toEqual({ status: 'error', type: 'not_found' });
    expect(bash.attach).toHaveBeenCalledOnce();
  });

  it('refuses a locator that no source claims', async () => {
    const bash = source('bash', 'job://');

    await expect(
      new MonitorRegistry([bash]).attach(context, {
        path: 'https://example.com/x',
      }),
    ).resolves.toEqual({ status: 'error', type: 'invalid_path' });
    expect(bash.attach).not.toHaveBeenCalled();
  });
});

function batch(monitorId: string, eligibleAt: string) {
  return asDouble<MonitorBatch>({
    monitorId,
    eligibleAt: new Date(eligibleAt),
  });
}

describe('MonitorRegistry.batches', () => {
  it('merges every source in eligibility order, ties by monitor id', async () => {
    const first = asDouble<MonitorSource>({
      batches: vi
        .fn()
        .mockResolvedValue([
          batch('b', '2026-12-01T10:00:02Z'),
          batch('d', '2026-12-01T10:00:01Z'),
        ]),
    });

    const second = asDouble<MonitorSource>({
      batches: vi
        .fn()
        .mockResolvedValue([
          batch('c', '2026-12-01T10:00:01Z'),
          batch('a', '2026-12-01T10:00:03Z'),
        ]),
    });

    const merged = await new MonitorRegistry([first, second]).batches(
      tx,
      scope,
      now,
    );

    expect(merged.map(({ monitorId }) => monitorId)).toEqual([
      'c',
      'd',
      'b',
      'a',
    ]);
  });

  it('passes the scope, time, and selection to every source', async () => {
    const batches = vi.fn().mockResolvedValue([]);
    const selection = { monitorId: 'm-1', includeUnready: true };

    await new MonitorRegistry([asDouble<MonitorSource>({ batches })]).batches(
      tx,
      scope,
      now,
      selection,
    );

    expect(batches).toHaveBeenCalledWith(tx, scope, now, selection);
  });
});

describe('MonitorRegistry.inspect', () => {
  const row = (id: string, sourceKind: string) =>
    asDouble<Monitor>({ id, sourceKind });

  it('asks a source only for its own rows and keeps the given row order', async () => {
    const inspect = vi.fn().mockResolvedValue([
      { id: 'm-2', state: 'denied' },
      { id: 'm-1', state: 'denied' },
    ]);

    const registry = new MonitorRegistry([
      asDouble<MonitorSource>({ kind: 'bash', inspect }),
    ]);

    const rows = [row('m-1', 'bash'), row('x', 'other'), row('m-2', 'bash')];
    const views = await registry.inspect(tx, rows, now, 'run_unavailable');

    expect(inspect).toHaveBeenCalledWith(
      tx,
      [rows[0], rows[2]],
      now,
      'run_unavailable',
    );
    expect(views).toEqual([
      { id: 'm-1', state: 'denied' },
      { id: 'm-2', state: 'denied' },
    ]);
  });

  it('does not call a source that owns none of the rows', async () => {
    const inspect = vi.fn();

    const views = await new MonitorRegistry([
      asDouble<MonitorSource>({ kind: 'bash', inspect }),
    ]).inspect(tx, [row('x', 'other')], now, null);

    expect(inspect).not.toHaveBeenCalled();
    expect(views).toEqual([]);
  });
});

describe('MonitorRegistry lifecycle', () => {
  const ended: EndedMonitor = {
    id: 'm-1',
    sourceKind: 'bash',
    chatId: 'chat-1',
  };

  function lifecycle() {
    const end = vi.fn().mockResolvedValue(undefined);
    const withdrawn = vi.fn().mockResolvedValue(undefined);

    const registry = new MonitorRegistry([
      asDouble<MonitorSource>({ kind: 'bash', end, withdrawn }),
    ]);

    vi.spyOn(MonitorStore.prototype, 'takeEnded').mockReturnValue([
      ended,
      asDouble<EndedMonitor>({ id: 'x', sourceKind: 'other' }),
    ]);

    return { registry, end, withdrawn };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stop retires the monitor and tells its source, only its own', async () => {
    const { registry, end } = lifecycle();

    const stop = vi
      .spyOn(MonitorStore.prototype, 'stop')
      .mockResolvedValue(true);

    await expect(registry.stop(tx, scope, 'm-1')).resolves.toBe(true);
    expect(stop).toHaveBeenCalledWith({ ...scope, id: 'm-1' }, 'stopped');
    expect(end).toHaveBeenCalledExactlyOnceWith(tx, [ended]);
  });

  it('stop reports false when nothing was retired, and calls no source', async () => {
    const { registry, end } = lifecycle();

    vi.spyOn(MonitorStore.prototype, 'stop').mockResolvedValue(false);
    vi.spyOn(MonitorStore.prototype, 'takeEnded').mockReturnValue([]);

    await expect(registry.stop(tx, scope, 'm-1')).resolves.toBe(false);
    expect(end).not.toHaveBeenCalled();
  });

  it('expireDue expires the Chat monitors and tells their sources', async () => {
    const { registry, end } = lifecycle();

    const expireDue = vi
      .spyOn(MonitorStore.prototype, 'expireDue')
      .mockResolvedValue();

    await registry.expireDue(tx, scope);
    expect(expireDue).toHaveBeenCalledExactlyOnceWith(scope);
    expect(end).toHaveBeenCalledExactlyOnceWith(tx, [ended]);
  });

  it('archive stops the Chat monitors and tells their sources', async () => {
    const { registry, end } = lifecycle();

    const archive = vi
      .spyOn(MonitorStore.prototype, 'archive')
      .mockResolvedValue();

    await registry.archive(tx, scope);
    expect(archive).toHaveBeenCalledExactlyOnceWith(scope);
    expect(end).toHaveBeenCalledExactlyOnceWith(tx, [ended]);
  });

  it('withdraw clears the batch, then lets the owning source skip its bytes', async () => {
    const { registry, end, withdrawn } = lifecycle();

    const withdraw = vi
      .spyOn(MonitorStore.prototype, 'withdraw')
      .mockResolvedValue(asDouble<Monitor>({ id: 'm-1', sourceKind: 'bash' }));

    await expect(
      registry.withdraw(tx, scope, { monitorId: 'm-1', deliveryId: 'd-1' }),
    ).resolves.toBe(true);
    expect(withdraw).toHaveBeenCalledWith({ ...scope, id: 'm-1' }, 'd-1');
    expect(end).toHaveBeenCalledOnce();
    expect(withdrawn).toHaveBeenCalledExactlyOnceWith(tx, 'm-1');
  });

  it('withdraw reports false and skips nothing when no batch matched', async () => {
    const { registry, withdrawn } = lifecycle();

    vi.spyOn(MonitorStore.prototype, 'withdraw').mockResolvedValue(undefined);

    await expect(
      registry.withdraw(tx, scope, { monitorId: 'm-1', deliveryId: 'd-1' }),
    ).resolves.toBe(false);
    expect(withdrawn).not.toHaveBeenCalled();
  });
});

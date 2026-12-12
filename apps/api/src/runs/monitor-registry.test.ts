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

describe('MonitorRegistry.end', () => {
  const ended: EndedMonitor = {
    id: 'm-1',
    sourceKind: 'bash',
    chatId: 'chat-1',
  };

  it('gives a source only the monitors it owns', async () => {
    const end = vi.fn().mockResolvedValue(undefined);

    await new MonitorRegistry([
      asDouble<MonitorSource>({ kind: 'bash', end }),
    ]).end(tx, [
      ended,
      asDouble<EndedMonitor>({ id: 'x', sourceKind: 'other' }),
    ]);

    expect(end).toHaveBeenCalledExactlyOnceWith(tx, [ended]);
  });

  it('calls no source that owns none of them', async () => {
    const end = vi.fn();

    await new MonitorRegistry([
      asDouble<MonitorSource>({ kind: 'bash', end }),
    ]).end(tx, [asDouble<EndedMonitor>({ id: 'x', sourceKind: 'other' })]);

    expect(end).not.toHaveBeenCalled();
  });
});

describe('MonitorRegistry.withdraw', () => {
  const batch = { monitorId: 'm-1', deliveryId: 'd-1' };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lets the owning source skip its bytes once the batch is withdrawn', async () => {
    const withdrawn = vi.fn().mockResolvedValue(undefined);

    const withdraw = vi
      .spyOn(MonitorStore.prototype, 'withdraw')
      .mockResolvedValue(asDouble<Monitor>({ id: 'm-1', sourceKind: 'bash' }));

    await expect(
      new MonitorRegistry([
        asDouble<MonitorSource>({ kind: 'bash', withdrawn }),
      ]).withdraw(tx, scope, batch),
    ).resolves.toBe(true);
    expect(withdraw).toHaveBeenCalledWith({ ...scope, id: 'm-1' }, 'd-1');
    expect(withdrawn).toHaveBeenCalledExactlyOnceWith(tx, 'm-1');
  });

  it('tells only the source that owns the withdrawn monitor', async () => {
    const other = vi.fn();
    const owner = vi.fn().mockResolvedValue(undefined);

    vi.spyOn(MonitorStore.prototype, 'withdraw').mockResolvedValue(
      asDouble<Monitor>({ id: 'm-1', sourceKind: 'bash' }),
    );

    await new MonitorRegistry([
      asDouble<MonitorSource>({ kind: 'other', withdrawn: other }),
      asDouble<MonitorSource>({ kind: 'bash', withdrawn: owner }),
    ]).withdraw(tx, scope, batch);

    expect(owner).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
  });

  it('reports false and skips nothing when no batch matched', async () => {
    const withdrawn = vi.fn();

    vi.spyOn(MonitorStore.prototype, 'withdraw').mockResolvedValue(undefined);

    await expect(
      new MonitorRegistry([
        asDouble<MonitorSource>({ kind: 'bash', withdrawn }),
      ]).withdraw(tx, scope, batch),
    ).resolves.toBe(false);
    expect(withdrawn).not.toHaveBeenCalled();
  });
});

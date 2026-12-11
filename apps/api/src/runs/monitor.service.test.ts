import { NotFoundException } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatsRepository } from '../chats/chats-repository';
import type { Chat, Monitor } from '../db/schema';
import type { Db, TenantRunner } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import { MonitorService } from './monitor.service';
import { MonitorStore } from './monitor-store';

const scope = { chatId: 'chat-1', ownerUserId: 'user-1' };
const chat = asDouble<Chat>({ id: 'chat-1', ownerUserId: 'user-1' });
const db: Db = drizzle.mock();

function setup() {
  const runAs = vi.fn(<T>(_userId: string, callback: (tx: Db) => Promise<T>) =>
    callback(db),
  );

  const registry = {
    expireDue: vi.fn().mockResolvedValue(undefined),
    inspect: vi.fn().mockResolvedValue([{ id: 'm-1', state: 'denied' }]),
    stop: vi.fn().mockResolvedValue(true),
  };

  const runs = {
    inspectionDelay: vi.fn().mockResolvedValue('run_unavailable'),
  };

  return {
    service: new MonitorService(
      asDouble<TenantRunner>({ runAs }),
      registry,
      runs,
    ),
    runAs,
    registry,
    runs,
  };
}

const row = (eligibleAt: Date | null) =>
  asDouble<Monitor>({ id: 'm-1', eligibleAt });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MonitorService.inspect', () => {
  it('runs as the owner and refuses a Chat the owner cannot lock', async () => {
    const { service, runAs, registry } = setup();

    vi.spyOn(ChatsRepository.prototype, 'lock').mockResolvedValue(undefined);

    await expect(service.inspect(scope)).rejects.toThrow(
      new NotFoundException('Chat not found'),
    );
    expect(runAs).toHaveBeenCalledWith('user-1', expect.any(Function));
    expect(registry.expireDue).not.toHaveBeenCalled();
  });

  it('expires due monitors before listing, and returns nothing for none', async () => {
    const { service, registry, runs } = setup();

    vi.spyOn(ChatsRepository.prototype, 'lock').mockResolvedValue(chat);
    vi.spyOn(MonitorStore.prototype, 'list').mockResolvedValue([]);

    await expect(service.inspect(scope)).resolves.toEqual([]);
    expect(registry.expireDue).toHaveBeenCalledWith(db, scope);
    expect(registry.inspect).not.toHaveBeenCalled();
    expect(runs.inspectionDelay).not.toHaveBeenCalled();
  });

  it('asks for the delay only when a batch is already due', async () => {
    const { service, registry, runs } = setup();
    const past = new Date(Date.now() - 60_000);
    const rows = [row(null), row(past)];

    vi.spyOn(ChatsRepository.prototype, 'lock').mockResolvedValue(chat);
    vi.spyOn(MonitorStore.prototype, 'list').mockResolvedValue(rows);

    await expect(service.inspect(scope)).resolves.toEqual([
      { id: 'm-1', state: 'denied' },
    ]);
    expect(runs.inspectionDelay).toHaveBeenCalledWith(
      db,
      chat,
      expect.any(Date),
    );

    const call = registry.inspect.mock.calls[0];

    expect(call?.[0]).toBe(db);
    expect(call?.[1]).toBe(rows);
    expect(call?.[2]).toBeInstanceOf(Date);
    expect(call?.[3]).toBe('run_unavailable');
  });

  it.each([
    ['no batch', null],
    ['a batch in the future', new Date(Date.now() + 3_600_000)],
  ])('reports no delay for %s', async (_name, eligibleAt) => {
    const { service, registry, runs } = setup();

    vi.spyOn(ChatsRepository.prototype, 'lock').mockResolvedValue(chat);
    vi.spyOn(MonitorStore.prototype, 'list').mockResolvedValue([
      row(eligibleAt),
    ]);

    await service.inspect(scope);
    expect(runs.inspectionDelay).not.toHaveBeenCalled();
    expect(registry.inspect.mock.calls[0]?.[3]).toBeNull();
  });
});

describe('MonitorService.stop', () => {
  it('stops the monitor as the owner', async () => {
    const { service, runAs, registry } = setup();

    await expect(service.stop(scope, 'm-1')).resolves.toBeUndefined();
    expect(runAs).toHaveBeenCalledWith('user-1', expect.any(Function));
    expect(registry.stop).toHaveBeenCalledWith(db, scope, 'm-1');
  });

  it('refuses a monitor that was not active', async () => {
    const { service, registry } = setup();

    registry.stop.mockResolvedValue(false);
    await expect(service.stop(scope, 'm-1')).rejects.toThrow(
      new NotFoundException('Active monitor not found'),
    );
  });
});

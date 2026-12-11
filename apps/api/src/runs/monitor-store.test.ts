import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatsRepository } from '../chats/chats-repository';
import type { Chat } from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import { MonitorStore } from './monitor-store';

const scope = { chatId: 'chat-1', ownerUserId: 'user-1' };
const clock = new Date('2026-12-01T10:00:00.000Z');

function setup(chat: Pick<Chat, 'archivedAt'> | undefined) {
  const db: Db = drizzle.mock();

  const lock = vi
    .spyOn(ChatsRepository.prototype, 'lock')
    .mockResolvedValue(chat === undefined ? undefined : asDouble<Chat>(chat));

  const execute = vi
    .spyOn(db, 'execute')
    .mockResolvedValue(
      asDouble<Awaited<ReturnType<Db['execute']>>>([{ now: clock }]),
    );

  const retire = vi.spyOn(MonitorStore.prototype, 'retire');

  return { store: new MonitorStore(db), lock, execute, retire };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MonitorStore.lockChat', () => {
  it('locks the Chat for its owner and returns the database clock', async () => {
    const { store, lock, execute, retire } = setup({ archivedAt: null });

    await expect(store.lockChat(scope)).resolves.toEqual(clock);
    expect(lock).toHaveBeenCalledWith('chat-1', 'user-1');
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[1]).toBe('objects');
    expect(retire).not.toHaveBeenCalled();
  });

  it('returns nothing for a Chat the owner cannot lock', async () => {
    const { store, execute, retire } = setup(undefined);

    await expect(store.lockChat(scope)).resolves.toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
    expect(retire).not.toHaveBeenCalled();
  });

  it('stops the monitors of an archived Chat and returns nothing', async () => {
    const { store, execute, retire } = setup({ archivedAt: new Date() });

    retire.mockResolvedValue(true);

    await expect(store.lockChat(scope)).resolves.toBeUndefined();
    expect(retire).toHaveBeenCalledOnce();
    expect(retire).toHaveBeenCalledWith(scope, 'stopped');
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('MonitorStore expiry and stop', () => {
  it('expires due monitors once the Chat is locked', async () => {
    const live = setup({ archivedAt: null });

    live.retire.mockResolvedValue(true);
    await live.store.expireDue(scope);
    expect(live.retire).toHaveBeenCalledOnce();
    expect(live.retire.mock.calls[0]?.[0]).toBe(scope);
    expect(live.retire.mock.calls[0]?.[1]).toBe('expired');
    expect(live.retire.mock.calls[0]?.[2]).toBeDefined();
  });

  it('does not expire when the Chat cannot be locked', async () => {
    const gone = setup(undefined);

    await gone.store.expireDue(scope);
    expect(gone.retire).not.toHaveBeenCalled();
  });

  it('stop reports false and retires nothing without the Chat lock', async () => {
    const { store, retire } = setup(undefined);

    await expect(store.stop({ ...scope, id: 'm-1' }, 'stopped')).resolves.toBe(
      false,
    );
    expect(retire).not.toHaveBeenCalled();
  });

  it('stop expires due monitors, then retires the named one in the requested state', async () => {
    const { store, retire } = setup({ archivedAt: null });

    retire.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(store.stop({ ...scope, id: 'm-1' }, 'denied')).resolves.toBe(
      false,
    );
    expect(retire.mock.calls.map(([, state]) => state)).toEqual([
      'expired',
      'denied',
    ]);
    expect(retire.mock.calls[1]?.[2]).toBeDefined();
  });

  it('archive retires every live monitor of the Chat as stopped, with no match', async () => {
    const { store, retire } = setup({ archivedAt: null });

    retire.mockResolvedValue(true);
    await store.archive(scope);
    expect(retire).toHaveBeenCalledOnce();
    expect(retire).toHaveBeenCalledWith(scope, 'stopped');
  });
});

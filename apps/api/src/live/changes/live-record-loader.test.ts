/**
 * TenantLiveRecordLoader.machine: a live Machine record is one the HTTP list
 * would show, so a status row for an unconfigured Machine, or any row while
 * Machines are disabled, is never read or pushed.
 */

import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatSeenMarkersRepository } from '../../chats/chat-seen-markers.repository';
import { ChatsRepository, type ListedChat } from '../../chats/chats-repository';
import {
  type MessagePreview,
  MessagesRepository,
} from '../../chats/messages-repository';
import { TenantDbService, type Db } from '../../db/tenant-db.service';
import type { MachinesConfig } from '../../instance-config/machines-config';
import { ChatJobsRepository } from '../../jobs/chat-jobs.repository';
import { MachineConnector } from '../../machines/machine-connector.service';
import type { MachineStatusRow } from '../../machines/machines-status';
import { MachinesStatusRepository } from '../../machines/machines-status.repository';

import { TenantLiveRecordLoader } from './live-record-loader';

const MACHINES: MachinesConfig = {
  ssh: { knownHostsFile: '/etc/stead/machine_known_hosts' },
  hosts: { devl: { destination: 'box' } },
};

const ROW: MachineStatusRow = {
  name: 'devl',
  firstContactAt: new Date('2026-01-01T00:00:00Z'),
  lastContactAt: new Date('2026-01-01T00:00:00Z'),
  lastFailureAt: null,
  lastFailureReason: null,
  hubProtocolVersion: 1,
  daemonProtocolVersion: 1,
  daemonVersion: '0.4.0',
  roots: ['/srv/projects'],
  facts: null,
  factsCapturedAt: null,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

function makeLoader(machines: MachinesConfig | undefined) {
  const db = drizzle.mock();

  const tenantDb = new TenantDbService({
    transaction: async <T>(callback: (tx: Db) => Promise<T>) => callback(db),
  });

  const repository = new MachinesStatusRepository(db, tenantDb);

  const findForLive = vi
    .spyOn(repository, 'findForLive')
    .mockImplementation((name) =>
      Promise.resolve(name === 'devl' || name === 'removed' ? ROW : undefined),
    );

  const connector = new MachineConnector({
    machines,
    hubVersion: '9.9.9',
    bindIdentity: () => Promise.resolve('match'),
  });

  return {
    loader: new TenantLiveRecordLoader(tenantDb, repository, connector),
    findForLive,
    db,
    tenantDb,
  };
}

describe('TenantLiveRecordLoader.chat', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const owner = 'owner-1';
  const chatId = 'chat-1';

  const chat: ListedChat = {
    workspacePin: null,
    id: chatId,
    ownerUserId: owner,
    title: 'Chat',
    visibility: 'private',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    archivedAt: null,
    modelSelection: null,
    projectId: null,
    workspaceRoot: null,
    workspaceExecutorId: null,
    workspaceGeneration: 0,
  };

  const preview: MessagePreview = {
    id: 'message-1',
    chatId,
    parts: [{ type: 'text', text: 'preview' }],
  };

  it('reads the preview for the requested chat only', async () => {
    const { loader, db, tenantDb } = makeLoader(MACHINES);

    vi.spyOn(tenantDb, 'runAs').mockImplementation(
      async <T>(_owner: string, callback: (tx: Db) => Promise<T>) =>
        callback(db),
    );

    const findByOwner = vi
      .spyOn(ChatsRepository.prototype, 'findByOwner')
      .mockResolvedValue([chat]);

    const findLatest = vi
      .spyOn(MessagesRepository.prototype, 'findLatestPerOwnedChat')
      .mockResolvedValue([preview]);

    vi.spyOn(ChatJobsRepository.prototype, 'countRunning').mockResolvedValue(
      new Map(),
    );

    const unseenRun = { id: 'run-1', outcome: 'failed' } as const;
    vi.spyOn(
      ChatSeenMarkersRepository.prototype,
      'findUnseenRuns',
    ).mockResolvedValue(new Map([[chatId, unseenRun]]));

    await expect(loader.chat(owner, chatId)).resolves.toMatchObject({
      id: chatId,
      lastMessage: 'preview',
      runningJobs: 0,
      unseenRun,
    });
    // An archived Chat still publishes its own live changes.
    expect(findByOwner).toHaveBeenCalledWith(owner, {
      ids: [chatId],
      archived: 'with',
    });
    expect(findLatest).toHaveBeenCalledWith(owner, [chatId]);
  });
});

describe('TenantLiveRecordLoader.machine', () => {
  it('returns the record of a configured Machine', async () => {
    const { loader } = makeLoader(MACHINES);

    await expect(loader.machine('devl')).resolves.toMatchObject({
      name: 'devl',
    });
  });

  it('returns nothing, without a read, for a Machine this configuration no longer lists', async () => {
    const { loader, findForLive } = makeLoader(MACHINES);

    await expect(loader.machine('removed')).resolves.toBeUndefined();
    expect(findForLive).not.toHaveBeenCalled();
  });

  it('returns nothing, without a read, while Machines are disabled', async () => {
    const { loader, findForLive } = makeLoader(undefined);

    await expect(loader.machine('devl')).resolves.toBeUndefined();
    expect(findForLive).not.toHaveBeenCalled();
  });
});

import { drizzle } from 'drizzle-orm/postgres-js';

import { ChatMessageDeliveriesRepository } from '../../chats/chat-message-deliveries.repository';
import { ChatsRepository } from '../../chats/chats-repository';
import { type Chat, type Run, type RunEvent } from '../../db/schema';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { type Db } from '../../db/tenant-db.service';
import { type InstanceConfigReader } from '../../instance-config/instance-config.service';
import { chatDeliveryRow } from '../../testing/chat-delivery-rows';
import { asDouble } from '../../testing/support';
import { RunEnqueueCollisionError } from '../errors/run-enqueue-collision-error';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { WriteChainsRepository } from '../write-chains-repository';
import { ChatMessageReplyService } from './chat-message-reply.service';
import * as finalReply from './final-reply';
import * as runMode from './message-run-mode';
import { type MessageRunService } from './message-run.service';
import * as writtenTurn from './written-turn';

const job = {
  runId: 'bbbbbbbb-0000-4000-8000-000000000001',
  userId: 'owner-1',
};

const written = chatDeliveryRow({
  id: 'written-1',
  senderRef: 'chat-a',
  writeBack: false,
  // The title of Chat A when it wrote.
  messageTitle: 'Old title',
});

const chatA = asDouble<Chat>({
  id: 'chat-a',
  ownerUserId: 'owner-1',
  title: 'Planner',
  archivedAt: null,
});

const relay = {
  kind: 'relay',
  answersDeliveryId: 'written-1',
  body: 'Done',
  replySeq: 7,
};

const notice = (endedRunStatus: 'failed' | 'expired') => ({
  kind: 'failure',
  answersDeliveryId: 'written-1',
  endedRunStatus,
});

/** The state in which a relay goes out; each case changes one part of it. */
function setup(
  state: {
    run?: Partial<Run> | null;
    turn?: writtenTurn.WrittenTurn | null;
    reply?: { body: string; replySeq: number } | null;
    chat?: Chat | null;
    answered?: boolean;
    wrote?: boolean;
    dropped?: boolean;
    accepted?: PermissionMode;
    delivery?: 'started' | 'queued' | null;
    count?: number | null;
    limit?: number | null;
    modes?: ReadonlyArray<PermissionMode>;
  } = {},
) {
  const tx: Db = drizzle.mock();
  const savepoint: Db = drizzle.mock();

  const transaction = vi
    .spyOn(tx, 'transaction')
    .mockImplementation((work) => work(asDouble(savepoint)));

  const run = asDouble<Run>({
    id: job.runId,
    chatId: 'chat-b',
    userId: job.userId,
    status: 'completed',
    cancelRequestedAt: null,
    permissionMode: 'bypass',
    writeChainId: 'chain-1',
    ...state.run,
  });

  const findRun = vi
    .spyOn(RunsRepository.prototype, 'findById')
    .mockResolvedValue(state.run === null ? undefined : run);

  const findTurn = vi
    .spyOn(writtenTurn, 'writtenTurnOf')
    .mockResolvedValue(
      state.turn === undefined
        ? { message: written, runIds: [job.runId, 'first-run'] }
        : (state.turn ?? undefined),
    );

  const wroteTo = vi
    .spyOn(writtenTurn, 'turnWroteTo')
    .mockResolvedValue(state.wrote ?? false);

  const findReply = vi
    .spyOn(finalReply, 'finalReplyOf')
    .mockResolvedValue(
      state.reply === undefined
        ? { body: 'Done', replySeq: 7 }
        : (state.reply ?? undefined),
    );

  const lock = vi
    .spyOn(ChatsRepository.prototype, 'lock')
    .mockResolvedValue(
      state.chat === undefined ? chatA : (state.chat ?? undefined),
    );

  vi.spyOn(ChatsRepository.prototype, 'findById').mockResolvedValue(
    asDouble<Chat>({ id: 'chat-b', title: 'Reviewer' }),
  );

  const hasAnswer = vi
    .spyOn(ChatMessageDeliveriesRepository.prototype, 'hasAnswer')
    .mockResolvedValue(state.answered ?? false);

  const findDrop = vi
    .spyOn(RunEventsRepository.prototype, 'findFirstByType')
    .mockResolvedValue(
      state.dropped === true ? asDouble<RunEvent>({ sequence: 9 }) : undefined,
    );

  vi.spyOn(runMode, 'latestOwnerMode').mockResolvedValue(
    'accepted' in state ? state.accepted : 'default',
  );

  const admit = vi.fn<MessageRunService['admit']>().mockResolvedValue({
    item: written,
    startedRunId: undefined,
    delivery:
      state.delivery === null ? undefined : (state.delivery ?? 'started'),
  });

  const charge = vi
    .spyOn(WriteChainsRepository.prototype, 'charge')
    .mockResolvedValue(state.count === null ? undefined : (state.count ?? 1));

  const append = vi
    .spyOn(RunEventsRepository.prototype, 'append')
    .mockResolvedValue(asDouble<RunEvent>({}));

  const runAs = vi.fn<(ownerUserId: string) => void>();

  const service = new ChatMessageReplyService(
    {
      runAs: (ownerUserId, work) => {
        runAs(ownerUserId);

        return work(tx);
      },
    },
    { admit },
    asDouble<InstanceConfigReader>({
      config: {
        runs: {
          maxWritesPerChain: state.limit === undefined ? 100 : state.limit,
          maxLiveSubagents: 8,
        },
        tools: { permissionModes: state.modes ?? ['default', 'bypass'] },
      },
    }),
  );

  return {
    tx,
    savepoint,
    transaction,
    run,
    findRun,
    findTurn,
    wroteTo,
    findReply,
    lock,
    hasAnswer,
    findDrop,
    admit,
    charge,
    append,
    runAs,
    send: () => service.send(job),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('ChatMessageReplyService.send', () => {
  it('relays the final reply as the ended Run, under the identity of the owner', async () => {
    const t = setup();
    await t.send();

    expect(t.runAs).toHaveBeenCalledExactlyOnceWith('owner-1');
    expect(t.findRun).toHaveBeenCalledExactlyOnceWith(job.runId, 'owner-1');
    expect(t.findTurn).toHaveBeenCalledExactlyOnceWith(t.tx, t.run);
    expect(t.lock).toHaveBeenCalledExactlyOnceWith('chat-a', 'owner-1');
    // A follow-up Run can take the reply over during the wait for the lock.
    expect(t.findReply).toHaveBeenCalledAfter(t.lock);
    expect(t.hasAnswer).toHaveBeenCalledExactlyOnceWith(
      { chatId: 'chat-a', ownerUserId: 'owner-1' },
      relay,
      [job.runId, 'first-run'],
    );
    expect(t.findDrop).toHaveBeenCalledExactlyOnceWith(
      job.runId,
      'owner-1',
      'chat_message.dropped',
    );
    expect(t.admit).toHaveBeenCalledExactlyOnceWith(t.savepoint, {
      chat: chatA,
      sender: { id: 'chat-b', title: 'Reviewer' },
      source: {
        id: job.runId,
        permissionMode: 'bypass',
        writeChainId: 'chain-1',
      },
      ...relay,
    });
    expect(t.charge).toHaveBeenCalledExactlyOnceWith('chain-1', 'owner-1', 100);
    expect(t.append).not.toHaveBeenCalled();
  });

  it.each(['failed', 'expired'] as const)(
    'sends a failure notice for a %s Run, and reads no reply',
    async (status) => {
      const t = setup({ run: { status } });
      await t.send();

      expect(t.admit.mock.calls[0]?.[1]).toMatchObject(notice(status));
      expect(t.findReply).not.toHaveBeenCalled();
    },
  );

  it.each(['failed', 'expired'] as const)(
    'sends a failure notice for a %s Run that a write back started',
    async (status) => {
      const t = setup({
        run: { status },
        turn: { message: { ...written, writeBack: true }, runIds: [] },
      });

      await t.send();

      expect(t.admit.mock.calls[0]?.[1]).toMatchObject(notice(status));
    },
  );

  it('sends with the mode that a worker gives the Run', async () => {
    const t = setup({ modes: ['default'] });
    await t.send();

    expect(t.admit.mock.calls[0]?.[1].source.permissionMode).toBe('default');
  });

  it('charges without a limit when the operator disables it', async () => {
    const t = setup({ limit: null });
    await t.send();

    expect(t.charge).toHaveBeenCalledExactlyOnceWith(
      'chain-1',
      'owner-1',
      null,
    );
    expect(t.append).not.toHaveBeenCalled();
  });

  it.each<[string, Parameters<typeof setup>[0]]>([
    ['the Run is not found', { run: null }],
    ['no written message started the turn', { turn: null }],
    [
      'the message names no sender Chat',
      { turn: { message: { ...written, senderRef: null }, runIds: [] } },
    ],
    [
      'a write back started the completed Run',
      { turn: { message: { ...written, writeBack: true }, runIds: [] } },
    ],
    ['the Run was cancelled', { run: { status: 'cancelled' } }],
    ['the Run still waits', { run: { status: 'awaiting_quota' } }],
    ...(['completed', 'failed', 'expired'] as const).map(
      (status): [string, Parameters<typeof setup>[0]] => [
        `the owner stopped the ${status} Run`,
        { run: { status, cancelRequestedAt: new Date() } },
      ],
    ),
    ['the final reply has no text', { reply: null }],
  ])('sends nothing when %s', async (_case, state) => {
    const t = setup(state);
    await t.send();

    expect(t.admit).not.toHaveBeenCalled();
    expect(t.append).not.toHaveBeenCalled();
  });

  it.each([{ answered: true }, { dropped: true }])(
    'sends and records nothing more after %o, also when it could not send now',
    async (state) => {
      const t = setup({ ...state, chat: null });
      await t.send();

      expect(t.admit).not.toHaveBeenCalled();
      expect(t.append).not.toHaveBeenCalled();
    },
  );
});

describe('a relay or a notice that Stead cannot send', () => {
  it('records no relay to a deleted Chat that the turn wrote to', async () => {
    const t = setup({ chat: null, wrote: true });
    await t.send();

    expect(t.wroteTo).toHaveBeenCalledExactlyOnceWith(
      t.tx,
      { message: written, runIds: [job.runId, 'first-run'] },
      { chatId: 'chat-a', ownerUserId: 'owner-1' },
    );
    expect(t.append).not.toHaveBeenCalled();
  });

  it.each([
    ['a failure notice', { run: { status: 'failed' as const }, chat: null }],
    ['a relay to a Chat that exists', { count: null }],
  ])('records %s also after a write', async (_case, state) => {
    const t = setup({ ...state, wrote: true });
    await t.send();

    expect(t.append).toHaveBeenCalledOnce();
  });

  it.each<[string, Parameters<typeof setup>[0], string]>([
    [
      'chat_archived',
      { chat: asDouble<Chat>({ ...chatA, archivedAt: new Date() }) },
      'Planner',
    ],
    ['unavailable', { accepted: undefined }, 'Planner'],
    ['unavailable', { delivery: null }, 'Planner'],
    ['write_chain_limit', { count: null }, 'Planner'],
    ['chat_not_found', { chat: null }, 'Old title'],
  ])('records %s for %o', async (reason, state, recipientTitle) => {
    const t = setup(state);
    await t.send();

    expect(t.append).toHaveBeenCalledExactlyOnceWith(
      job.runId,
      'chat_message.dropped',
      { kind: 'relay', reason, recipientChatId: 'chat-a', recipientTitle },
    );
  });

  it('records no title for a Chat that lost its title', async () => {
    const t = setup({
      run: { status: 'failed' },
      chat: asDouble<Chat>({ ...chatA, title: null }),
      count: null,
    });

    await t.send();

    expect(t.append.mock.calls[0]?.[2]).toMatchObject({
      kind: 'failure',
      recipientTitle: null,
    });
  });
});

describe('a failure of the transaction', () => {
  it.each([
    ['a deadlock', Object.assign(new Error('deadlock'), { code: '40P01' })],
    ['a queue id collision', new RunEnqueueCollisionError('run', 'run')],
  ])('runs the whole again after %s', async (_case, failure) => {
    const t = setup();
    t.admit.mockRejectedValueOnce(failure);
    await t.send();

    expect(t.runAs).toHaveBeenCalledTimes(2);
    expect(t.lock).toHaveBeenCalledTimes(2);
    expect(t.append).not.toHaveBeenCalled();
  });

  it('fails on another error, so the queue tries again', async () => {
    const t = setup();

    const failure = Object.assign(new Error('duplicate'), {
      code: '23505',
      constraint_name: 'another_unique',
    });

    t.admit.mockRejectedValue(failure);

    await expect(t.send()).rejects.toBe(failure);
    expect(t.append).not.toHaveBeenCalled();
  });
});

/**
 * Messages of a linked owner through the real queue and a Run worker: the send,
 * the current Chat, and what the bot sends back.
 */

import { Logger } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import request from 'supertest';

import { ChatsRepository } from '../chats/chats-repository';
import { partsToText } from '../chats/context-builder';
import { MessagesRepository } from '../chats/messages-repository';
import { chatDeliveries, chats, messages, runs, users } from '../db/schema';
import { TenantDbService, type Db } from '../db/tenant-db.service';
import { ModelNotAvailableError } from '../models/models.service';
import { RunDispatchService } from '../runs/run-dispatch.service';
import { RunSettlement } from '../runs/execution/run-settlement.service';
import { RunEventsRepository, RunsRepository } from '../runs/runs-repository';
import {
  registerOwner,
  startTelegramApp,
  type TelegramApp,
} from '../testing/telegram-app';
import {
  startTelegramBotApi,
  type TelegramBotApi,
} from '../testing/telegram-bot-api';
import { TelegramLinksRepository } from './links/telegram-links.repository';
import { TelegramReplyWorker } from './replies/telegram-reply.worker';

vi.setConfig({ testTimeout: 60_000 });

const WAIT = { timeout: 20_000, interval: 100 };
const FAILED = 'The work in Stead failed. Open Stead to see why.';
const MODEL = 'system:openai:gpt-5.5';

let nextAccount = Date.now() * 10;

describe('messages from Telegram', () => {
  let api: TelegramBotApi;
  let app: TelegramApp;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    api = await startTelegramBotApi();
    app = await startTelegramApp({
      telegram: {
        token: '{env:TEST_TELEGRAM_BOT_TOKEN}',
        apiOrigin: api.origin,
      },
    });
    tenantDb = app.app.get(TenantDbService);
  });

  afterAll(async () => {
    await app?.close();
    api?.close();
  });

  beforeEach(() => {
    app.models.client.responses = ['fake assistant'];
    app.models.client.turns.length = 0;
    app.models.client.delayMs = 0;
    api.sent.length = 0;
  });

  afterEach(() => vi.restoreAllMocks());

  /** A user without a session, because sign-up has a rate limit. */
  async function createOwner() {
    const id = crypto.randomUUID();
    const email = `telegram-${id}@test.com`;
    await tenantDb.runAs(id, (tx) =>
      tx.insert(users).values({ id, email, name: 'Owner' }),
    );

    return { id, email, cookie: '' };
  }

  /** An owner with a linked account, and with a session when a test needs it. */
  async function linkedOwner({ session = false } = {}) {
    const owner = session ? await registerOwner(app.http) : await createOwner();
    nextAccount += 1;
    const account = nextAccount;

    const as = <T>(work: (tx: Db) => Promise<T>) =>
      tenantDb.runAs(owner.id, work);

    await as((tx) =>
      new TelegramLinksRepository(tx, owner.id).link({
        id: String(account),
        displayName: '@ann',
      }),
    );

    const link = () =>
      as((tx) => new TelegramLinksRepository(tx, owner.id).find());

    return {
      ...owner,
      as,
      link,
      say: (text: string) => api.receive(account, { text }),
      photo: () => api.receive(account),
      /** What the bot sent to this account. */
      heard: () =>
        api.sent
          .filter(({ chatId }) => chatId === String(account))
          .map(({ text }) => text),
      hears: async (...texts: Array<unknown>) =>
        vi.waitFor(() => {
          expect(
            api.sent
              .filter(({ chatId }) => chatId === String(account))
              .map(({ text }) => text),
          ).toEqual(texts);
        }, WAIT),
      chats: () =>
        as((tx) => tx.select().from(chats).orderBy(desc(chats.createdAt))),
      texts: (chatId: string) =>
        as(async (tx) =>
          (
            await tx
              .select()
              .from(messages)
              .where(eq(messages.chatId, chatId))
              .orderBy(messages.seq)
          ).flatMap(({ role, parts }) =>
            partsToText(parts) === '' ? [] : [`${role}: ${partsToText(parts)}`],
          ),
        ),
      runs: () => as((tx) => tx.select().from(runs).orderBy(runs.createdAt)),
      current: async () => {
        const chatId = (await link())?.currentChatId;

        if (!chatId) throw new Error('no current Chat');

        return chatId;
      },
      /** A send in the web client. */
      sendOnWeb: (chatId: string, text: string) =>
        request(app.http)
          .post(`/api/v1/chats/${chatId}/messages`)
          .set('Cookie', owner.cookie)
          .send({
            message: {
              id: crypto.randomUUID(),
              parts: [{ type: 'text', text }],
            },
          }),
    };
  }

  type Owner = Awaited<ReturnType<typeof linkedOwner>>;

  /** A Run that admission judges live: no job yet, and a new row. */
  const liveRun = (
    owner: Owner,
    chatId: string,
    permissionMode: 'default' | 'bypass',
  ) =>
    owner.as(async (tx) => {
      const message = await new MessagesRepository(tx).create({
        chatId,
        role: 'user',
        senderUserId: owner.id,
        parts: [{ type: 'text', text: 'seed' }],
      });

      const created = await new RunsRepository(tx).create({
        chatId,
        messageId: message.id,
        userId: owner.id,
        modelId: MODEL,
        permissionMode,
      });

      const run = await new RunsRepository(tx).markStarted(
        created.id,
        owner.id,
      );

      if (!run) throw new Error('the Run did not start');

      return run;
    });

  it('starts a Chat with the first message, and the reply comes back', async () => {
    const owner = await linkedOwner();
    app.models.client.responses = ['Two pull requests.', 'Yes.'];

    owner.say('What changed today?');
    await owner.hears('Two pull requests.');

    const chatId = await owner.current();
    expect(await owner.chats()).toEqual([
      expect.objectContaining({ id: chatId, ownerSurface: 'telegram' }),
    ]);
    expect(await owner.runs()).toEqual([
      expect.objectContaining({ permissionMode: 'default', origin: 'owner' }),
    ]);

    // The next message goes to the same Chat.
    owner.say('Both merged?');
    await owner.hears('Two pull requests.', 'Yes.');
    expect(await owner.texts(chatId)).toEqual([
      'user: What changed today?',
      'assistant: Two pull requests.',
      'user: Both merged?',
      'assistant: Yes.',
    ]);
  });

  it('steers a live Run, and each answer arrives', async () => {
    const owner = await linkedOwner();
    app.models.client.responses = ['First answer', 'Second answer'];
    app.models.client.delayMs = 1500;

    owner.say('First question');
    await vi.waitFor(() => {
      expect(app.models.client.turns).toHaveLength(1);
    }, WAIT);
    owner.say('Second question');

    await owner.hears('First answer', 'Second answer');
    expect(await owner.runs()).toHaveLength(1);
  });

  it('is quiet after the owner moved to the web client, and answers again later', async () => {
    const owner = await linkedOwner({ session: true });
    owner.say('Hello');
    await owner.hears('fake assistant');
    const chatId = await owner.current();

    await owner.sendOnWeb(chatId, 'From the desk').expect(200);
    await vi.waitFor(async () => {
      expect((await owner.runs()).map(({ status }) => status)).toEqual([
        'completed',
        'completed',
      ]);
    }, WAIT);

    app.models.client.responses = ['Back on the phone'];
    owner.say('And now?');
    await owner.hears('fake assistant', 'Back on the phone');
  });

  it('starts another Chat with /new, and the last one still answers by name', async () => {
    const owner = await linkedOwner();
    app.models.client.delayMs = 2500;
    app.models.client.responses = ['Late answer'];
    owner.say('Slow question');
    await vi.waitFor(() => {
      expect(app.models.client.turns).toHaveLength(1);
    }, WAIT);
    const first = await owner.current();
    await owner.as((tx) =>
      tx.update(chats).set({ title: 'Plans' }).where(eq(chats.id, first)),
    );

    owner.say('/new');
    await owner.hears(
      'Your next message starts a new Chat.',
      'Plans\n\nLate answer',
    );

    app.models.client.delayMs = 0;
    app.models.client.responses = ['Fresh'];
    owner.say('/new Plan the week');
    await vi.waitFor(() => {
      expect(owner.heard().at(-1)).toBe('Fresh');
    }, WAIT);
    const second = await owner.current();
    expect(second).not.toBe(first);
    expect(await owner.texts(second)).toEqual([
      'user: Plan the week',
      'assistant: Fresh',
    ]);
  });

  it.each([
    ['archived', { archivedAt: new Date() }],
    ['deleted', undefined],
  ])('starts a new Chat when the current one is %s', async (_name, change) => {
    const owner = await linkedOwner();
    owner.say('Hello');
    await owner.hears('fake assistant');
    const first = await owner.current();

    await owner.as((tx) =>
      change
        ? tx.update(chats).set(change).where(eq(chats.id, first))
        : tx.delete(chats).where(eq(chats.id, first)),
    );
    owner.say('Again');
    await owner.hears('fake assistant', 'fake assistant');

    expect(await owner.current()).not.toBe(first);
    expect(await owner.texts(first)).toEqual(
      change ? ['user: Hello', 'assistant: fake assistant'] : [],
    );
  });

  it('answers a photo and a command of the web client, and stores nothing', async () => {
    const owner = await linkedOwner();
    const commands: unknown = expect.stringContaining('I know three commands');

    owner.photo();
    owner.say('/compact keep the plan');
    owner.say('/help');
    await owner.hears('I read text only.', commands, commands);
    expect(await owner.chats()).toEqual([]);

    // A path is a text.
    owner.say('/home/leo/app does not start');
    await owner.hears(
      'I read text only.',
      commands,
      commands,
      'fake assistant',
    );
  });

  it('never joins a bypass Run: the message waits for it', async () => {
    const owner = await linkedOwner();
    owner.say('Hello');
    await owner.hears('fake assistant');
    const chatId = await owner.current();
    const run = await liveRun(owner, chatId, 'bypass');

    owner.say('Delete it');
    await owner.hears(
      'fake assistant',
      'Your message waits for the end of the work in this Chat.',
    );
    expect(
      await owner.as((tx) =>
        tx
          .select({
            mode: chatDeliveries.mode,
            state: chatDeliveries.state,
            settings: chatDeliveries.settings,
          })
          .from(chatDeliveries),
      ),
    ).toEqual([
      expect.objectContaining({
        mode: 'queue',
        state: 'pending',
        settings: { permissionMode: 'default' },
      }),
    ]);

    // The end of that Run starts one of its own, with its own mode.
    app.models.client.responses = ['Deleted'];
    await app.app.get(RunSettlement, { strict: false }).finishRun({
      runId: run.id,
      userId: owner.id,
      status: 'completed',
    });
    await vi.waitFor(() => {
      expect(owner.heard().at(-1)).toBe('Deleted');
    }, WAIT);
    expect((await owner.runs()).at(-1)).toMatchObject({
      permissionMode: 'default',
      status: 'completed',
    });
  });

  it('lets the signed-in owner steer a bypass Run with a waiting message', async () => {
    const owner = await linkedOwner({ session: true });
    owner.say('Hello');
    await owner.hears('fake assistant');
    const chatId = await owner.current();
    await liveRun(owner, chatId, 'bypass');
    owner.say('Delete it');
    await vi.waitFor(() => {
      expect(owner.heard()).toHaveLength(2);
    }, WAIT);

    const [item] = await owner.as((tx) =>
      tx.select({ id: chatDeliveries.id }).from(chatDeliveries),
    );

    const changed = await request(app.http)
      .patch(`/api/v1/chats/${chatId}/deliveries/${item?.id}`)
      .set('Cookie', owner.cookie)
      .send({ mode: 'steer' })
      .expect(200);

    expect(changed.body).toMatchObject({ mode: 'steer', state: 'pending' });
  });

  it('starts nothing for a message after /unlink', async () => {
    const owner = await linkedOwner();
    owner.say('/unlink');
    owner.say('Hello');
    await owner.hears('The link to Stead is removed.');

    // The updates of one bot are handled in order, so this one is the last.
    const other = await linkedOwner();
    other.say('Hello');
    await other.hears('fake assistant');
    expect(owner.heard()).toHaveLength(1);
    expect(await owner.chats()).toEqual([]);
  });

  it('puts the message after a bare /new in another Chat', async () => {
    const owner = await linkedOwner();
    owner.say('Hello');
    await owner.hears('fake assistant');
    const first = await owner.current();

    owner.say('/new');
    owner.say('Hello again');
    await vi.waitFor(() => {
      expect(owner.heard()).toHaveLength(3);
    }, WAIT);

    expect(await owner.current()).not.toBe(first);
    expect(await owner.texts(first)).toEqual([
      'user: Hello',
      'assistant: fake assistant',
    ]);
  });

  it('joins a live Run of its own mode without an answer', async () => {
    const owner = await linkedOwner();
    owner.say('Hello');
    await owner.hears('fake assistant');
    await liveRun(owner, await owner.current(), 'default');

    owner.say('One more thing');
    await vi.waitFor(async () => {
      expect(
        await owner.as((tx) =>
          tx.select({ mode: chatDeliveries.mode }).from(chatDeliveries),
        ),
      ).toEqual([{ mode: 'steer' }]);
    }, WAIT);
    expect(owner.heard()).toEqual(['fake assistant']);
  });

  it('says so when the settings of the Chat start no Run, and handles the next message', async () => {
    const owner = await linkedOwner();
    vi.spyOn(app.models, 'resolveSelection').mockImplementationOnce(() => {
      throw new ModelNotAvailableError('gone');
    });

    owner.say('Hello');
    owner.say('/start');
    await owner.hears(
      expect.stringContaining('cannot start work with the settings'),
      expect.stringContaining(owner.email),
    );
    expect(await owner.chats()).toEqual([]);
    expect(await owner.link()).toMatchObject({ currentChatId: null });
  });

  it('sends one notice for a failed or expired Run, without its error, and none for a cancelled one', async () => {
    const owner = await linkedOwner();
    owner.say('Hello');
    await owner.hears('fake assistant');
    const chatId = await owner.current();
    const dispatch = app.app.get(RunDispatchService, { strict: false });

    const end = async (status: 'failed' | 'expired' | 'cancelled') => {
      const run = await liveRun(owner, chatId, 'default');
      await owner.as(async (tx) => {
        const ended = await new RunsRepository(tx).markFinished(
          run.id,
          owner.id,
          status,
          { error: { message: 'secret detail' } },
        );

        if (!ended) throw new Error('the Run did not end');
        await dispatch.enqueueMessageReply(tx, ended);
      });
    };

    await end('failed');
    await owner.hears('fake assistant', FAILED);
    await end('cancelled');
    await end('expired');
    await owner.hears('fake assistant', FAILED, FAILED);
  });

  it('divides a long reply, waits for a rate limit, and repeats no part', async () => {
    const owner = await linkedOwner();
    const text = `${'x'.repeat(999)}\n`.repeat(9).trim();
    app.models.client.responses = [text];

    // The first part goes out, and Telegram limits the second.
    api.refuse('sendMessage', 'accept');
    api.refuse('sendMessage', {
      status: 429,
      body: { ok: false, parameters: { retry_after: 1 } },
    });
    owner.say('Tell me everything');

    await vi.waitFor(() => {
      expect(owner.heard()).toHaveLength(3);
    }, WAIT);
    expect(owner.heard().join('')).toBe(text);
  });

  it('repeats at most the part that a stopped process sent', async () => {
    const owner = await linkedOwner();
    const text = `${'x'.repeat(999)}\n`.repeat(9).trim();
    app.models.client.responses = [text];
    owner.say('Tell me everything');
    await vi.waitFor(() => {
      expect(owner.heard()).toHaveLength(3);
    }, WAIT);
    const [first, ...later] = owner.heard();

    // The queue repeats the job of a process that stopped before it settled.
    const [run] = await owner.runs();
    await app.app.get(TelegramReplyWorker, { strict: false }).send({
      runId: run?.id ?? '',
      userId: owner.id,
      part: 0,
      rateLimits: 0,
    });

    // The reply of another owner, enqueued after it, is the last one.
    const other = await linkedOwner();
    app.models.client.responses = ['Done'];
    other.say('Hello');
    await other.hears('Done');
    expect(owner.heard()).toEqual([first, ...later, first]);
  });

  it('sends nothing after the owner removed the link during a Run', async () => {
    const owner = await linkedOwner({ session: true });
    app.models.client.delayMs = 1500;
    owner.say('Slow question');
    await vi.waitFor(() => {
      expect(app.models.client.turns).toHaveLength(1);
    }, WAIT);

    await request(app.http)
      .delete('/api/v1/me/telegram/link')
      .set('Cookie', owner.cookie)
      .expect(204);
    await vi.waitFor(async () => {
      expect((await owner.runs())[0]?.status).toBe('completed');
    }, WAIT);

    owner.say('Still there?');
    const other = await linkedOwner();
    other.say('Hello');
    await other.hears('fake assistant');
    expect(owner.heard()).toEqual([]);
    expect(await owner.runs()).toHaveLength(1);
  });

  it('keeps two owners apart', async () => {
    const ownerA = await linkedOwner();
    const ownerB = await linkedOwner();
    ownerA.say('Question of A');
    await ownerA.hears('fake assistant');
    const chatA = await ownerA.current();

    // A link that names the Chat of another owner opens a new one instead.
    await ownerB.as((tx) =>
      new TelegramLinksRepository(tx, ownerB.id).setCurrentChat(chatA),
    );
    ownerB.say('Question of B');
    await ownerB.hears('fake assistant');

    expect(await ownerB.current()).not.toBe(chatA);
    expect(await ownerB.chats()).toHaveLength(1);
    expect(await ownerA.texts(chatA)).toEqual([
      'user: Question of A',
      'assistant: fake assistant',
    ]);
    expect(ownerA.heard()).toEqual(['fake assistant']);
  });

  it('starts one Run when the handling fails and is repeated', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const owner = await linkedOwner();
    // The last statement of the send fails, after the message and the Run.
    vi.spyOn(
      TelegramLinksRepository.prototype,
      'setCurrentChat',
    ).mockRejectedValueOnce(new Error('connection lost'));

    owner.say('Hello');
    await owner.hears('fake assistant');

    expect(await owner.chats()).toHaveLength(1);
    expect(await owner.runs()).toHaveLength(1);
  });

  it('answers a Run that a host message starts later in the Chat', async () => {
    const owner = await linkedOwner();
    owner.say('Start a job');
    await owner.hears('fake assistant');
    const chatId = await owner.current();
    const dispatch = app.app.get(RunDispatchService, { strict: false });

    // The end of a Run that no owner message started, as a job notice makes it.
    await owner.as(async (tx) => {
      const trigger = await new MessagesRepository(tx).create({
        chatId,
        role: 'user',
        senderUserId: null,
        parts: [],
      });

      const run = await new RunsRepository(tx).create({
        chatId,
        messageId: trigger.id,
        userId: owner.id,
        modelId: MODEL,
      });

      await new RunEventsRepository(tx).append(run.id, 'run.created', {
        messageId: trigger.id,
      });
      await new MessagesRepository(tx).create({
        chatId,
        role: 'assistant',
        senderUserId: null,
        inReplyTo: trigger.id,
        parts: [{ type: 'text', text: 'The job is done.' }],
        usage: { runId: run.id, status: 'completed' },
      });

      const ended = await new RunsRepository(tx).markFinished(
        run.id,
        owner.id,
        'completed',
      );

      if (!ended) throw new Error('the Run did not end');
      await dispatch.enqueueMessageReply(tx, ended);
    });

    await owner.hears('fake assistant', 'The job is done.');
    expect(
      await owner.as((tx) =>
        new ChatsRepository(tx).findById(chatId, owner.id),
      ),
    ).toMatchObject({ ownerSurface: 'telegram' });
  });
});

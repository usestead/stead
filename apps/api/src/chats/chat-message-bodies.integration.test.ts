/**
 * The owner reads of what the history leaves out (`owner-chat-history`) over
 * real HTTP and Postgres: the body of one tool call and the text of context
 * items, and that nobody else can read either.
 */

import { randomUUID } from 'node:crypto';
import { type Server } from 'node:http';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { chats, messages } from '../db/schema';
import { TenantDbService } from '../db/tenant-db.service';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { cookieOf, expectRegisteredUserId } from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';
import { ChatsRepository, MessagesRepository } from './chats-repository';
import { RunningReplyRepository } from './running-reply-repository';

if (!process.env.POSTGRES_URL) {
  throw new Error('POSTGRES_URL is required for message body tests');
}

vi.setConfig({ testTimeout: 30_000 });

const RETAINED_DATA = 'UkVUQUlORURCWVRFUw==';
const THUMBNAIL = 'data:image/webp;base64,AAAA';
const LONG_TEXT = 'line\n'.repeat(2000);
const CONTEXT_TEXT = '<system-reminder>Use pnpm.</system-reminder>';

describe('message bodies (HTTP)', () => {
  let app: INestApplication<Server>;
  let http: Server;
  let tenantDb: TenantDbService;
  let owner = { cookie: '', userId: '' };
  let stranger = { cookie: '', userId: '' };
  let chatId = '';
  let questionId = '';
  let replyId = '';
  const runId = randomUUID();

  async function register(name: string) {
    const res = await request(http)
      .post('/auth/v1/register')
      .send({
        email: `bodies-${name}-${Date.now()}@example.com`,
        password: TEST_PASSWORD,
        name,
      });

    expect(res.status).toBe(201);
    const body: unknown = res.body;
    expectRegisteredUserId(body);

    return { cookie: cookieOf(res), userId: body.user.id };
  }

  /** A Chat with one question and one settled reply. */
  async function seedTurn(reply: {
    parts: Array<unknown>;
    usage: { runId?: string; status: string } | null;
  }) {
    return tenantDb.runAs(owner.userId, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId: owner.userId,
        title: 'Bodies',
      });

      const repository = new MessagesRepository(tx);

      const question = await repository.create({
        chatId: chat.id,
        role: 'user',
        senderUserId: owner.userId,
        parts: [
          {
            type: 'data-context',
            data: {
              v: 1,
              producer: 'instructions',
              form: 'snapshot',
              text: CONTEXT_TEXT,
              payload: { files: [] },
            },
          },
          { type: 'text', text: 'Read it' },
        ],
      });

      const answer = await repository.create({
        chatId: chat.id,
        role: 'assistant',
        senderUserId: null,
        parts: reply.parts,
        usage: reply.usage,
        inReplyTo: question.id,
      });

      return { chatId: chat.id, questionId: question.id, replyId: answer.id };
    });
  }

  function readCall(input: {
    cookie?: string;
    chat?: string;
    message?: string;
    call?: string;
    run?: string | null;
  }) {
    const run = input.run === undefined ? runId : input.run;

    return request(http)
      .get(
        `/api/v1/chats/${input.chat ?? chatId}/messages/${input.message ?? replyId}/tool-calls/${input.call ?? 'call_0'}`,
      )
      .query(run === null ? {} : { runId: run })
      .set('Cookie', input.cookie ?? owner.cookie);
  }

  function readContext(input: {
    cookie?: string;
    chat?: string;
    message?: string;
  }) {
    return request(http)
      .get(
        `/api/v1/chats/${input.chat ?? chatId}/messages/${input.message ?? questionId}/context-items`,
      )
      .set('Cookie', input.cookie ?? owner.cookie);
  }

  const toolPart = {
    type: 'tool-read',
    toolCallId: 'call_0',
    state: 'output-available',
    input: { path: 'shot.png', i: 'Reading' },
    output: {
      status: 'success',
      text: LONG_TEXT,
      display: { thumbnail: THUMBNAIL },
    },
    providerMetadata: { openai: { itemId: 'SECRET_ITEM' } },
    sdkRefusal: { errorText: 'SECRET_REFUSAL', input: {} },
    retainedMedia: {
      mediaType: 'image/png',
      width: 1,
      height: 1,
      data: RETAINED_DATA,
    },
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .compile();

    app = mod.createNestApplication();
    configureApp(app);
    await app.listen(0);
    http = app.getHttpServer();
    tenantDb = app.get(TenantDbService);
    owner = await register('owner');
    stranger = await register('stranger');
    ({ chatId, questionId, replyId } = await seedTurn({
      parts: [{ type: 'text', text: 'Here' }, toolPart],
      usage: { runId, status: 'completed' },
    }));
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns the full body that the history shows as a label', async () => {
    const history = await request(http)
      .get(`/api/v1/chats/${chatId}/messages`)
      .set('Cookie', owner.cookie);

    expect(history.status).toBe(200);
    expect(history.text).not.toContain(LONG_TEXT.slice(0, 400));
    expect(history.text).not.toContain(CONTEXT_TEXT);
    expect(history.body).toMatchObject({
      messages: [
        { id: questionId },
        {
          id: replyId,
          parts: [
            { type: 'text', text: 'Here' },
            {
              type: 'tool-read',
              toolCallId: 'call_0',
              bodyDeferred: true,
              input: { path: 'shot.png' },
              output: { status: 'success' },
            },
          ],
        },
      ],
    });

    const body = await readCall({});

    expect(body.status).toBe(200);
    expect(body.body).toEqual({
      input: toolPart.input,
      output: toolPart.output,
    });
    expect(body.text).not.toMatch(/SECRET_|UkVUQUlO/u);
  });

  it('returns the error text of a failed call', async () => {
    const failed = await seedTurn({
      parts: [
        {
          type: 'tool-bash',
          toolCallId: 'call_0',
          state: 'output-error',
          input: { command: 'false' },
          errorText: LONG_TEXT,
        },
      ],
      usage: { runId, status: 'completed' },
    });

    const body = await readCall({
      chat: failed.chatId,
      message: failed.replyId,
    });

    expect(body.status).toBe(200);
    expect(body.body).toEqual({
      input: { command: 'false' },
      errorText: LONG_TEXT,
    });
  });

  it('reads an old reply that names no Run only without one', async () => {
    const old = await seedTurn({ parts: [toolPart], usage: null });
    const target = { chat: old.chatId, message: old.replyId };

    expect((await readCall({ ...target, run: null })).status).toBe(200);
    expect((await readCall(target)).status).toBe(404);
    // A reply that names its Run is never read by the call id alone.
    expect((await readCall({ run: null })).status).toBe(404);
  });

  it('does not find a call of a running reply, nor the old call after a Regenerate reused its id', async () => {
    const turn = await seedTurn({
      parts: [toolPart],
      usage: { runId, status: 'completed' },
    });

    const target = { chat: turn.chatId, message: turn.replyId };
    const nextRunId = randomUUID();

    await tenantDb.runAs(owner.userId, (tx) =>
      new RunningReplyRepository(tx).upsertRunningReply({
        chatId: turn.chatId,
        inReplyTo: turn.questionId,
        usage: {
          status: 'running',
          complete: false,
          runId: nextRunId,
          attemptId: randomUUID(),
          modelId: 'test-model',
        },
        followUpAction: 'regenerate',
      }),
    );
    expect((await readCall(target)).status).toBe(404);
    expect((await readCall({ ...target, run: nextRunId })).status).toBe(404);

    await tenantDb.runAs(owner.userId, (tx) =>
      tx
        .update(messages)
        .set({
          parts: [{ ...toolPart, output: 'the new result' }],
          usage: { runId: nextRunId, status: 'completed' },
        })
        .where(eq(messages.id, turn.replyId)),
    );
    expect((await readCall(target)).status).toBe(404);

    const current = await readCall({ ...target, run: nextRunId });

    expect(current.status).toBe(200);
    expect(current.body).toHaveProperty('output', 'the new result');
  });

  it('returns the exact context text of a message in stored order', async () => {
    const items = await readContext({});

    expect(items.status).toBe(200);
    expect(items.body).toEqual({
      items: [
        {
          type: 'data-context',
          data: {
            v: 1,
            producer: 'instructions',
            form: 'snapshot',
            text: CONTEXT_TEXT,
            payload: { files: [] },
          },
        },
      ],
    });

    const none = await readContext({ message: replyId });

    expect(none.body).toEqual({ items: [] });
  });

  it('gives every reader without access the answer of a random id', async () => {
    const other = await seedTurn({
      parts: [toolPart],
      usage: { runId, status: 'completed' },
    });

    const missingCall = await readCall({ message: randomUUID() });
    const missingItems = await readContext({ message: randomUUID() });

    expect(missingCall.status).toBe(404);
    expect(missingItems.status).toBe(404);

    const foreign = [
      await readCall({ cookie: stranger.cookie }),
      // The message exists, but under another Chat of the same owner.
      await readCall({ chat: other.chatId }),
      await readCall({ chat: randomUUID() }),
    ];

    for (const answer of foreign) {
      expect(answer.status).toBe(404);
      expect(answer.body).toEqual(missingCall.body);
    }

    const foreignItems = [
      await readContext({ cookie: stranger.cookie }),
      await readContext({ chat: other.chatId }),
    ];

    for (const answer of foreignItems) {
      expect(answer.status).toBe(404);
      expect(answer.body).toEqual(missingItems.body);
    }

    await tenantDb.runAs(owner.userId, (tx) =>
      tx
        .update(chats)
        .set({ visibility: 'public' })
        .where(eq(chats.id, other.chatId)),
    );

    const publicTarget = { chat: other.chatId, cookie: stranger.cookie };

    expect(
      (await readCall({ ...publicTarget, message: other.replyId })).status,
    ).toBe(404);
    expect(
      (await readContext({ ...publicTarget, message: other.questionId }))
        .status,
    ).toBe(404);
    expect((await readCall({ cookie: '' })).status).toBe(401);
    expect((await readCall({ message: 'not-a-uuid' })).status).toBe(400);
  });
});

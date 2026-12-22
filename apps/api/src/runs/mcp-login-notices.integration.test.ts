/**
 * Login notices of owner-scoped MCP servers (add-owner-mcp-oauth D11) on a
 * real worker and Postgres: what a Run writes to its reply, its event stream,
 * and `chats.mcp_login_notices`, across later Runs, retries, Continue,
 * Regenerate, and an entry during a Run. The client sets are scripted at
 * their snapshot methods; `mcp/` tests cover how they reach a state.
 *
 * Requires TEST_DATABASE_URL (throws without it); run by `test:integration`.
 */

import { randomUUID } from 'node:crypto';

import { isRecord } from '@workspace/runtime-safety';
import { eq } from 'drizzle-orm';

import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { ChatsService } from '../chats/management/chats.service';
import { createRunForMessage } from '../chats/run-creation';
import { chats, type McpLoginNotices } from '../db/schema';
import type { McpLoginCard, WorkspaceLoginCard } from '../mcp/mcp-login-card';
import { OwnerServerClients } from '../mcp/owner-server-clients';
import type { WorkspaceMcpServerState } from '../mcp/owner-server-clients';
import {
  WorkspaceMcpClients,
  type WorkspaceMcpKey,
} from '../mcp/workspace-mcp-clients';
import {
  answer,
  call,
  useSegmentsFixture,
  type SeededRun,
} from '../testing/run-segments.test-fixture';
import { noopQueryEmbedder } from '../testing/chat-search-query-embedder.stub';
import { noopEmbedDispatch } from '../testing/search-embed-dispatch.stub';
import { noopReindexDispatch } from '../testing/search-reindex-dispatch.stub';
import type { ScriptedStep } from '../testing/scripted-model-step';
import { createUser, seedRun } from '../testing/worker-harness';
import { RunsRepository } from './runs-repository';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'mcp-login-notices.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

vi.setConfig({ testTimeout: 90_000 });

const MACHINE = 'login-notices-host';
const SETTINGS: McpLoginCard = { serverName: 'docs', action: 'settings' };

const auth = (id: string): WorkspaceMcpServerState => ({
  id,
  state: 'unavailable',
  reason: 'auth',
});

const available = (id: string): WorkspaceMcpServerState => ({
  id,
  state: 'available',
});

const connect = (serverName: string): WorkspaceLoginCard => ({
  serverName,
  resourceOrigin: 'https://mcp.example.com',
  issuerHost: 'login.example.com',
  action: 'connect',
});

const confirm = (serverName: string, digest: string): WorkspaceLoginCard => ({
  ...connect(serverName),
  action: 'confirm',
  confirm: {
    root: '/workspace',
    resource: 'https://mcp.example.com/mcp',
    issuer: 'https://login.example.com',
    digest,
    digestKeyId: 'key-1',
  },
});

/** What the owner-scoped client sets of one attempt report. */
type ScriptedServers = {
  declared: ReadonlyArray<WorkspaceMcpServerState>;
  cards: ReadonlyArray<McpLoginCard>;
  /** The Workspace states, when they do not follow from the cards. */
  refused?: ReadonlyArray<WorkspaceMcpServerState>;
};

describe('login notices of owner-scoped MCP servers', () => {
  const fx = useSegmentsFixture('login-notices', {
    allowedTools: ['read', 'enter_workspace'],
    localMachine: MACHINE,
  });

  const { db, events, messages, seed, launch, terminal } = fx;

  /** What the two client sets report to the next attempt start. */
  let servers: ScriptedServers;

  beforeEach(() => {
    servers = { declared: [], cards: [] };
    const { moduleRef } = fx.harness;
    const owner = moduleRef.get(OwnerServerClients, { strict: false });
    const workspace = moduleRef.get(WorkspaceMcpClients, { strict: false });

    const state = (key: WorkspaceMcpKey) => ({
      key,
      servers:
        servers.refused ??
        servers.cards.map(({ serverName }) => auth(serverName)),
    });

    vi.spyOn(owner, 'serverStates').mockImplementation(() => servers.declared);
    vi.spyOn(workspace, 'loginCards').mockImplementation(() => servers.cards);
    vi.spyOn(workspace, 'stateForKey').mockImplementation(state);
    vi.spyOn(workspace, 'startForChat').mockImplementation((key) =>
      Promise.resolve(state(key)),
    );
    vi.spyOn(workspace, 'addToAttempt').mockImplementation((key) =>
      Promise.resolve(state(key)),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Binds a Chat to the scratch directory, as a start location does. */
  const bind = (chatId: string) =>
    db((tx) =>
      tx
        .update(chats)
        .set({
          workspaceRoot: `machine://${MACHINE}${fx.directory}`,
          workspaceExecutorId: MACHINE,
          workspaceGeneration: 1,
        })
        .where(eq(chats.id, chatId)),
    );

  /** A later Run of the same Chat, for a new message. */
  async function nextRun(chatId: string): Promise<SeededRun> {
    const modelId = `login-notices-${randomUUID()}`;

    const seeded = await seedRun({
      tenantDb: fx.harness.tenantDb,
      userId: fx.userId,
      modelId,
      chatId,
      text: 'next message',
    });

    return { ...seeded, modelId };
  }

  async function complete(
    seeded: Pick<SeededRun, 'chatId' | 'runId' | 'userMessage' | 'modelId'>,
    text = 'done',
    before: ReadonlyArray<ScriptedStep> = [],
  ) {
    const launched = await launch(seeded, [...before, answer(text)]);
    expect((await terminal(seeded.runId)).status).toBe('completed');
    // The attempt really dispatched: its answer closes the Chat.
    expect((await fx.lines(seeded.chatId)).at(-1)).toBe(`assistant:${text}`);

    return launched;
  }

  /** The cards the reply to `messageId` holds, in stored order. */
  async function replyCards(chatId: string, messageId: string) {
    const reply = (await messages(chatId)).find(
      (message) => message.inReplyTo === messageId,
    );

    return (reply?.parts ?? []).flatMap((part) =>
      isRecord(part) && part['type'] === 'data-mcp-login-card'
        ? [part['data']]
        : [],
    );
  }

  const notices = async (chatId: string) =>
    (await db((tx) => new ChatsRepository(tx).findById(chatId, fx.userId)))
      ?.mcpLoginNotices;

  const store = (chatId: string, value: McpLoginNotices) =>
    db((tx) =>
      new ChatsRepository(tx).updateMcpLoginNotices(chatId, fx.userId, value),
    );

  /** A follow-up Run of the last turn, as its admission creates it. */
  async function followUp(
    source: SeededRun,
    action:
      | { action: 'regenerate'; notice: true }
      | { action: 'continue'; keptParts: Array<unknown> },
  ): Promise<SeededRun> {
    const run = await db(async (tx) => {
      const trigger = await new MessagesRepository(tx).findById(
        source.chatId,
        fx.userId,
        source.userMessage.id,
      );

      if (!trigger) throw new Error('The follow-up trigger was not found.');

      return (
        await createRunForMessage(
          tx,
          {
            userId: fx.userId,
            chatId: source.chatId,
            modelId: source.modelId,
            selector: source.modelId,
            effort: undefined,
            selectedEffort: undefined,
            selectionRevision: null,
            permissionMode: 'default',
            targetRunId: randomUUID(),
            followUp: {
              ...action,
              sourceRunId: source.runId,
              replacesUsage: true,
            },
          },
          trigger,
        )
      ).run;
    });

    return { ...source, runId: run.id };
  }

  it('A Run continues without the server, and a multi-step Run keeps its notice', async () => {
    servers.declared = [auth('docs')];
    const seeded = await seed();

    const launched = await complete(seeded, 'done', [
      call('first', 'read', { path: fx.directory }),
      call('second', 'read', { path: fx.directory }),
    ]);

    expect(await replyCards(seeded.chatId, seeded.userMessage.id)).toEqual([
      SETTINGS,
    ]);
    expect(await notices(seeded.chatId)).toEqual({
      docs: { card: SETTINGS, replyTo: seeded.userMessage.id },
    });

    // The notice shows live: its event follows the first request, and the
    // Run is still far from its end.
    const log = await events(seeded.runId);
    const types = log.map((event) => event.eventType);
    const shown = types.indexOf('run.mcp_login_card');

    expect(types[shown - 1]).toBe('model.requested');
    expect(types.indexOf('tool.requested')).toBeGreaterThan(shown);
    expect(types.filter((type) => type === 'run.mcp_login_card')).toHaveLength(
      1,
    );
    expect(log[shown]?.payload).toEqual({ card: SETTINGS });

    // The record and the reminder name the server and the reason only (F5).
    expect((await fx.run(seeded.runId))?.turnToolAvailability).toContainEqual({
      server: 'docs',
      state: 'unavailable',
      reason: 'auth',
    });
    expect(launched.prompts()[0]?.join('\n')).toContain(
      'Unavailable tools:\n- MCP server `docs`: "login required" (`auth`)',
    );

    // The model does not see the notice, in this Run or the next one.
    const later = await nextRun(seeded.chatId);
    const next = await complete(later);

    // The unchanged state adds no second reminder.
    expect(
      next.prompts()[0]?.join('\n').split('MCP server `docs`'),
    ).toHaveLength(2);

    for (const prompt of [...launched.prompts(), ...next.prompts()]) {
      expect(prompt.join('\n')).not.toMatch(/login-card|settings/i);
    }
  });

  it.each([['docs'], ['DOCS']])(
    'A Workspace entry named %s like the declared server in auth adds no entry, card, or notice',
    async (name) => {
      const colliding: WorkspaceMcpServerState = {
        id: name,
        state: 'unavailable',
        reason: 'name_collision',
      };

      servers = {
        declared: [auth('docs')],
        cards: [connect(name)],
        refused: [colliding],
      };
      const seeded = await seed();
      await bind(seeded.chatId);

      const entry = { server: 'docs', state: 'unavailable', reason: 'auth' };

      const recorded = async (runId: string) =>
        (await fx.run(runId))?.turnToolAvailability?.filter(
          (item) => 'server' in item,
        );

      const first = await complete(seeded);

      expect(await recorded(seeded.runId)).toEqual([entry]);
      expect(await replyCards(seeded.chatId, seeded.userMessage.id)).toEqual([
        SETTINGS,
      ]);

      const later = await nextRun(seeded.chatId);
      const second = await complete(later);

      expect(await recorded(later.runId)).toEqual([entry]);
      expect(await replyCards(later.chatId, later.userMessage.id)).toEqual([]);
      expect(first.prompts()[0]?.join('\n').split('MCP server `')).toHaveLength(
        2,
      );
      expect(
        second.prompts()[0]?.join('\n').split('MCP server `'),
      ).toHaveLength(2);
    },
  );

  it('No repeat while the server stays down, and a connected server can get a notice again', async () => {
    servers.declared = [auth('docs')];
    const first = await seed();
    await complete(first);

    const second = await nextRun(first.chatId);
    await complete(second);
    expect(await replyCards(first.chatId, second.userMessage.id)).toEqual([]);
    expect(await notices(first.chatId)).toEqual({
      docs: { card: SETTINGS, replyTo: first.userMessage.id },
    });

    servers.declared = [available('docs')];
    const third = await nextRun(first.chatId);
    await complete(third);
    expect(await replyCards(first.chatId, third.userMessage.id)).toEqual([]);
    expect(await notices(first.chatId)).toEqual({});

    servers.declared = [auth('docs')];
    const fourth = await nextRun(first.chatId);
    await complete(fourth);
    expect(await replyCards(first.chatId, fourth.userMessage.id)).toEqual([
      SETTINGS,
    ]);
  });

  it('A Chat that starts in a Workspace gets its Confirm card, a changed digest a new one, and a lost grant a Connect card', async () => {
    servers.cards = [confirm('tracker', 'digest-1')];
    const first = await seed();
    await bind(first.chatId);
    await complete(first);
    expect(await replyCards(first.chatId, first.userMessage.id)).toEqual([
      confirm('tracker', 'digest-1'),
    ]);

    servers.cards = [confirm('tracker', 'digest-2')];
    const second = await nextRun(first.chatId);
    await complete(second);
    expect(await replyCards(first.chatId, second.userMessage.id)).toEqual([
      confirm('tracker', 'digest-2'),
    ]);

    servers.cards = [connect('tracker')];
    const third = await nextRun(first.chatId);
    await complete(third);
    expect(await replyCards(first.chatId, third.userMessage.id)).toEqual([
      connect('tracker'),
    ]);
  });

  it('A forked Chat gets its own notice', async () => {
    servers.cards = [connect('tracker')];
    const source = await seed();
    await bind(source.chatId);
    await complete(source);

    const fork = await new ChatsService(
      fx.harness.tenantDb,
      noopReindexDispatch(),
      noopEmbedDispatch(),
      noopQueryEmbedder(),
      { archive: vi.fn() },
    ).forkChat(source.chatId, fx.userId);

    expect(await notices(fork.id)).toEqual({});
    const first = await nextRun(fork.id);
    await complete(first);
    expect(await replyCards(fork.id, first.userMessage.id)).toEqual([
      connect('tracker'),
    ]);
  });

  it('An entry result card is recorded with its result and not repeated', async () => {
    servers.cards = [connect('tracker')];
    const first = await seed();

    const launched = await complete(first, 'entered', [
      call('enter', 'enter_workspace', { path: fx.directory }),
    ]);

    expect(await replyCards(first.chatId, first.userMessage.id)).toEqual([
      connect('tracker'),
    ]);
    expect(await notices(first.chatId)).toEqual({
      tracker: { card: connect('tracker'), replyTo: first.userMessage.id },
    });
    expect(launched.prompts().flat().join('\n')).not.toContain(
      'login.example.com',
    );

    const second = await nextRun(first.chatId);
    await complete(second);
    expect(await replyCards(first.chatId, second.userMessage.id)).toEqual([]);
  });

  /** The state a dispatched attempt whose worker died leaves for the retry. */
  async function crashedAttempt(card: McpLoginCard): Promise<SeededRun> {
    const seeded = await seed();
    await store(seeded.chatId, {
      [card.serverName]: { card, replyTo: seeded.userMessage.id },
    });
    await db((tx) =>
      new MessagesRepository(tx).createAssistantReplyIfAbsent({
        chatId: seeded.chatId,
        inReplyTo: seeded.userMessage.id,
        parts: [{ type: 'data-mcp-login-card', data: card }],
        usage: { status: 'running', complete: false },
      }),
    );
    await db((tx) =>
      new RunsRepository(tx).markStarted(seeded.runId, fx.userId),
    );

    return seeded;
  }

  it('A retry keeps one notice, and one entry-result card', async () => {
    servers.declared = [auth('docs')];
    const noticed = await crashedAttempt(SETTINGS);
    await complete(noticed);
    expect(await replyCards(noticed.chatId, noticed.userMessage.id)).toEqual([
      SETTINGS,
    ]);

    // The Workspace the lost attempt entered is bound, so its server is known.
    servers = { declared: [], cards: [connect('tracker')] };
    const entered = await crashedAttempt(connect('tracker'));
    await bind(entered.chatId);
    await complete(entered);
    expect(await replyCards(entered.chatId, entered.userMessage.id)).toEqual([
      connect('tracker'),
    ]);
  });

  it('A Regenerate keeps the notice of the reply it replaces', async () => {
    servers.declared = [auth('docs')];
    const source = await seed();
    await complete(source);

    const again = await followUp(source, {
      action: 'regenerate',
      notice: true,
    });

    await complete(again, 'another answer');

    expect(await replyCards(source.chatId, source.userMessage.id)).toEqual([
      SETTINGS,
    ]);
  });

  it.each([
    ['A Continue keeps one notice', 'digest-1'],
    ['A Continue replaces a kept card', 'digest-2'],
  ])('%s', async (_name, current) => {
    servers.cards = [confirm('tracker', 'digest-1')];
    const source = await seed();
    await bind(source.chatId);
    await launch(source, [
      call('kept-read', 'read', { path: fx.directory }),
      [{ type: 'error', message: 'scripted failure' }],
    ]);
    expect((await terminal(source.runId)).status).toBe('failed');

    const failed = (await messages(source.chatId)).find(
      (message) => message.inReplyTo === source.userMessage.id,
    );

    expect(await replyCards(source.chatId, source.userMessage.id)).toEqual([
      confirm('tracker', 'digest-1'),
    ]);

    servers.cards = [confirm('tracker', current)];

    const continued = await followUp(source, {
      action: 'continue',
      keptParts: failed?.parts ?? [],
    });

    await complete(continued, 'continued');
    expect(await replyCards(source.chatId, source.userMessage.id)).toEqual([
      confirm('tracker', current),
    ]);
  });

  it('leaves the state alone in a read-only Run, and gives another owner no write', async () => {
    servers.declared = [auth('docs')];
    const first = await seed();
    await complete(first);
    const before = await notices(first.chatId);

    servers.declared = [];
    const modelId = `login-notices-${randomUUID()}`;

    const readOnly = await seedRun({
      tenantDb: fx.harness.tenantDb,
      userId: fx.userId,
      modelId,
      chatId: first.chatId,
      permissionMode: 'read-only',
    });

    await complete({ ...readOnly, modelId });
    expect(await notices(first.chatId)).toEqual(before);

    const other = await createUser(fx.harness.db, 'login-notices-other');
    await fx.harness.tenantDb.runAs(other, (tx) =>
      new ChatsRepository(tx).updateMcpLoginNotices(first.chatId, other, {}),
    );
    await fx.harness.tenantDb.runAs(other, (tx) =>
      new ChatsRepository(tx).updateMcpLoginNotices(
        first.chatId,
        fx.userId,
        {},
      ),
    );
    expect(await notices(first.chatId)).toEqual(before);
  });
});

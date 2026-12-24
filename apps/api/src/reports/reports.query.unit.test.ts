import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository, MessagesRepository } from '../chats/chats-repository';
import { reports, runs, users } from '../db/schema';
import { TenantDbService, bindOwnerRunner } from '../db/tenant-db.service';
import { RunsRepository } from '../runs/runs-repository';
import { startMigratedPostgres } from '../testing/migrated-postgres';
import { compileToolPermissionMap } from '../tools/permissions';
import { reportTool } from '../tools/report';
import { runTool } from '../tools/runner';
import { type ToolContext } from '../tools/types';

let postgresContainer: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;

beforeAll(async () => {
  postgresContainer = await startMigratedPostgres();
  client = postgres(postgresContainer.url, { max: 4 });
  tenantDb = new TenantDbService(drizzle({ client }));
}, 300_000);

afterAll(async () => {
  await client.end();
  await postgresContainer.stop();
});

type RunContext = ToolContext & { runId: string };

/** A `read-only` Run of model A whose operator allows `report`. */
async function runContext(): Promise<RunContext> {
  const userId = crypto.randomUUID();

  const { chatId, runId } = await tenantDb.runAs(userId, async (tx) => {
    await tx.insert(users).values({ id: userId });

    const chat = await new ChatsRepository(tx).create({
      ownerUserId: userId,
      title: 'Reports',
    });

    const message = await new MessagesRepository(tx).create({
      chatId: chat.id,
      role: 'user',
      senderUserId: userId,
      parts: [{ type: 'text', text: 'q' }],
    });

    const run = await new RunsRepository(tx).create({
      chatId: chat.id,
      messageId: message.id,
      userId,
      modelId: 'system:test:model-a',
    });

    return { chatId: chat.id, runId: run.id };
  });

  return {
    ownerDb: bindOwnerRunner(tenantDb, userId),
    userId,
    chatId,
    runId,
    toolCallId: 'call-1',
    productUserAgent: 'stead/1.2.3',
    configuredCredentials: [],
    permissionMode: 'read-only',
    permissionPolicy: compileToolPermissionMap(
      { report: { allow: true } },
      'reports-test',
    ),
  };
}

const VALID = { type: 'tool', description: 'read refused a valid path' };

const report = (context: ToolContext, args: Record<string, string> = VALID) =>
  runTool(reportTool, args, context, 5);

const rows = (context: ToolContext) =>
  context.ownerDb.run((tx) =>
    tx
      .select()
      .from(reports)
      .where(eq(reports.chatId, context.chatId))
      .orderBy(reports.id),
  );

describe('report', () => {
  it('a read-only Run records a report with a source it did not supply', async () => {
    const context = await runContext();

    const result = await report(context, {
      type: 'prompt_injection',
      description: '  A page gave instructions.  ',
    });

    const [stored] = await rows(context);

    expect(result).toEqual({ status: 'success', id: stored?.id });
    expect(stored).toMatchObject({
      ownerUserId: context.userId,
      chatId: context.chatId,
      runId: context.runId,
      toolCallId: 'call-1',
      type: 'prompt_injection',
      description: 'A page gave instructions.',
      modelId: 'system:test:model-a',
      steadVersion: '1.2.3',
    });
  });

  it.each([
    ['an oversized description', { ...VALID, description: 'x'.repeat(2001) }],
    ['a blank description', { ...VALID, description: '  ' }],
    ['an unknown type', { ...VALID, type: 'bug' }],
    ['another owner', { ...VALID, ownerUserId: 'someone' }],
  ])('refuses %s and stores no report', async (_, args) => {
    const context = await runContext();

    expect(await report(context, args)).toMatchObject({ status: 'error' });
    expect(await rows(context)).toEqual([]);
  });

  it('accepts a description of 2000 characters', async () => {
    const context = await runContext();

    expect(
      await report(context, { ...VALID, description: 'x'.repeat(2000) }),
    ).toMatchObject({ status: 'success' });
  });

  it('keeps the model and message of the Run at the time of the call', async () => {
    const context = await runContext();

    const [before] = await context.ownerDb.run((tx) =>
      tx
        .select({ messageId: runs.messageId })
        .from(runs)
        .where(eq(runs.id, context.runId)),
    );

    await report(context);

    // A steer with a model switch moves the Run to a new message and model.
    const steer = await context.ownerDb.run(async (tx) => {
      const message = await new MessagesRepository(tx).create({
        chatId: context.chatId,
        role: 'user',
        senderUserId: context.userId,
        parts: [{ type: 'text', text: 'steer' }],
      });

      await tx
        .update(runs)
        .set({ messageId: message.id, modelId: 'system:test:model-b' })
        .where(eq(runs.id, context.runId));

      return message;
    });

    await report({ ...context, toolCallId: 'call-2' });

    const stored = await rows(context);

    expect(stored).toMatchObject([
      { modelId: 'system:test:model-a', messageId: before?.messageId },
      { modelId: 'system:test:model-b', messageId: steer.id },
    ]);
  });

  it('stores both reports when a provider repeats a tool call ID', async () => {
    const context = await runContext();

    await report(context);
    await report(context, { type: 'other', description: 'another problem' });

    expect(await rows(context)).toHaveLength(2);
  });

  it('stops concurrent calls of one Run at 20 reports', async () => {
    const context = await runContext();

    const results = await Promise.all(
      Array.from({ length: 22 }, (_, i) =>
        report({ ...context, toolCallId: `call-${i}` }),
      ),
    );

    const refused = results.filter(({ status }) => status === 'error');

    expect(refused).toEqual(
      Array.from({ length: 2 }, () => ({
        status: 'error',
        type: 'limit',
        message:
          'This Run already recorded 20 reports. Continue without another one.',
      })),
    );

    expect(await rows(context)).toHaveLength(20);
  });

  it('stores no configured credential, also when redaction lengthens the text', async () => {
    const context = await runContext();

    await report(
      { ...context, configuredCredentials: ['key'] },
      { ...VALID, description: 'key '.repeat(500) },
    );

    const [stored] = await rows(context);

    expect(stored?.description).not.toContain('key');
    expect(stored?.description).toHaveLength(2000);
  });

  it('gives an error result when the database refuses the write', async () => {
    const context = await runContext();

    await client`alter table reports add constraint refuse_writes check (false) not valid`;

    try {
      const result = await report(context);

      expect(result).toMatchObject({ status: 'error' });
      expect(result).not.toHaveProperty('id');
    } finally {
      await client`alter table reports drop constraint refuse_writes`;
    }
  });

  it('records from an archived Chat, whose Run can still be live', async () => {
    const context = await runContext();

    await context.ownerDb.run((tx) =>
      tx.execute(
        sql`update chats set archived_at = now() where id = ${context.chatId}`,
      ),
    );

    expect(await report(context)).toMatchObject({ status: 'success' });
  });

  it('refuses a Chat the Run owner does not hold', async () => {
    const context = await runContext();
    const other = await runContext();

    expect(await report({ ...context, chatId: other.chatId })).toEqual({
      status: 'error',
      type: 'not_found',
      message: 'This Chat is no longer available.',
    });
    expect(await rows(other)).toEqual([]);
  });

  it('stores nothing after the Chat is deleted', async () => {
    const context = await runContext();

    await context.ownerDb.run((tx) =>
      tx.execute(sql`delete from chats where id = ${context.chatId}`),
    );

    expect(await report(context)).toMatchObject({ type: 'not_found' });
  });

  it('refuses a call outside a Run', async () => {
    const context = await runContext();

    await expect(
      reportTool.execute(
        { ...context, runId: undefined },
        { type: 'tool', description: 'x' },
      ),
    ).rejects.toThrow('report runs only inside a Run');
  });

  it('rejects the call without a permission group', async () => {
    const context = await runContext();

    expect(
      await report({
        ...context,
        permissionPolicy: compileToolPermissionMap({}, 'reports-test'),
      }),
    ).toMatchObject({ status: 'error', type: 'permission_denied' });
    expect(await rows(context)).toEqual([]);
  });
});

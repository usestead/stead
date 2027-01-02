import { HttpException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { z } from 'zod';

import { ChatsRepository } from '../chats/chats-repository';
import { chatLinks, monitors, users } from '../db/schema';
import { TenantDbService, bindOwnerRunner } from '../db/tenant-db.service';
import { parsePullRequestLink } from '../github/pull-request-link';
import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { startMigratedPostgres } from '../testing/migrated-postgres';
import { linkTool, unlinkTool } from '../tools/link';
import { compileToolPermissionMap } from '../tools/permissions';
import { runTool } from '../tools/runner';
import { type ToolContext } from '../tools/types';
import { ChatLinkStore } from './chat-link-store';
import { ChatLinksService } from './owner/chat-links.service';

let postgresContainer: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;
const owners: Array<string> = [];

beforeAll(async () => {
  postgresContainer = await startMigratedPostgres();
  client = postgres(postgresContainer.url, { max: 4 });
  tenantDb = new TenantDbService(drizzle({ client }));
}, 300_000);

afterAll(async () => {
  for (const id of owners)
    await tenantDb.runAs(id, (tx) => tx.delete(users).where(eq(users.id, id)));

  await client.end();
  await postgresContainer.stop();
});

const PR = 'https://github.com/usestead/stead/pull/7';

const NO_ALLOW =
  'Tool call rejected before execution by operator permissions. No allow rule permits this call. Do not retry this call, delegate it to another agent, or change permission settings to bypass the rejection. You may pursue the same goal through other permitted tools in reasonable ways that respect the intent of this denial, but do not misuse a permitted tool to carry out the rejected action. In-run approval is unavailable. Continue with other permitted work; if this action is essential, finish what remains, then stop and explain the blocked step to the user, who can adjust the permission rules.';

const pr = (n: number) => `https://github.com/usestead/stead/pull/${n}`;

async function chatContext(
  groups: Record<string, { allow: true }> = {
    link: { allow: true },
    unlink: { allow: true },
  },
): Promise<ToolContext & { runId: string }> {
  const ownerUserId = crypto.randomUUID();

  await tenantDb.runAs(ownerUserId, (tx) =>
    tx.insert(users).values({ id: ownerUserId }),
  );
  owners.push(ownerUserId);

  const chat = await tenantDb.runAs(ownerUserId, (tx) =>
    new ChatsRepository(tx).create({ ownerUserId, title: 'Links' }),
  );

  return {
    ownerDb: bindOwnerRunner(tenantDb, ownerUserId),
    userId: ownerUserId,
    chatId: chat.id,
    runId: crypto.randomUUID(),
    configuredCredentials: [],
    permissionMode: 'read-only',
    permissionPolicy: compileToolPermissionMap(groups, 'chat-links-test'),
  };
}

const link = (context: ToolContext, path: string) =>
  runTool(linkTool, { path }, context, 5);

const unlink = (context: ToolContext, path: string) =>
  runTool(unlinkTool, { path }, context, 5);

function rows(context: ToolContext) {
  return context.ownerDb.run((tx) =>
    tx
      .select()
      .from(chatLinks)
      .where(eq(chatLinks.chatId, context.chatId))
      .orderBy(chatLinks.createdAt),
  );
}

async function fill(context: ToolContext & { runId: string }, n: number) {
  await context.ownerDb.run((tx) =>
    tx.insert(chatLinks).values(
      Array.from({ length: n }, (_, i) => ({
        ownerUserId: context.userId,
        chatId: context.chatId,
        url: pr(1000 + i),
        linkKey: pr(1000 + i),
        origin: 'tool' as const,
        runId: context.runId,
      })),
    ),
  );
}

function archive(context: ToolContext) {
  return context.ownerDb.run((tx) =>
    tx.execute(
      sql`update chats set archived_at = now() where id = ${context.chatId}`,
    ),
  );
}

describe('link', () => {
  it('a read-only Run links a pull request and gets its URL', async () => {
    const context = await chatContext();

    expect(await link(context, `${PR}#issuecomment-1`)).toEqual({
      status: 'success',
      url: PR,
    });
    expect(await rows(context)).toEqual([
      expect.objectContaining({
        url: PR,
        linkKey: PR,
        origin: 'tool',
        runId: context.runId,
        ownerUserId: context.userId,
      }),
    ]);
  });

  it('rejects a call without a permission group as no_allow', async () => {
    const context = await chatContext({});

    expect(await link(context, PR)).toEqual({
      status: 'error',
      type: 'permission_denied',
      message: NO_ALLOW,
    });
    expect(await rows(context)).toEqual([]);
  });

  it('refuses a pull request sub-page and adds no link', async () => {
    const context = await chatContext();

    expect(await link(context, `${PR}/files`)).toEqual({
      status: 'error',
      type: 'invalid_path',
      message:
        'Supply the URL of one GitHub pull request, https://github.com/OWNER/REPO/pull/N, or one GitLab merge request, https://gitlab.com/GROUP/PROJECT/-/merge_requests/N.',
    });
    expect(await rows(context)).toEqual([]);
  });

  it('keeps the first spelling when two spellings name one link', async () => {
    const context = await chatContext();
    const first = 'https://github.com/Usestead/Stead/pull/7';

    expect(await link(context, first)).toEqual({
      status: 'success',
      url: first,
    });
    expect(await link(context, PR)).toEqual({ status: 'success', url: first });
    expect((await rows(context)).map(({ url }) => url)).toEqual([first]);
  });

  it('links a merge request once for two spellings of its project', async () => {
    const context = await chatContext();
    const url = 'https://gitlab.com/G/p/-/merge_requests/7';

    expect(await link(context, `${url}#note_1`)).toEqual({
      status: 'success',
      url,
    });
    expect(await link(context, url.toLowerCase())).toEqual({
      status: 'success',
      url,
    });
    expect(await rows(context)).toHaveLength(1);
  });

  it('changes nothing when the same pull request is linked again', async () => {
    const context = await chatContext();
    const firstRun = context.runId;

    await link(context, PR);
    expect(await link({ ...context, runId: crypto.randomUUID() }, PR)).toEqual({
      status: 'success',
      url: PR,
    });
    expect(await rows(context)).toEqual([
      expect.objectContaining({ runId: firstRun }),
    ]);
  });

  it('starts no monitor', async () => {
    const context = await chatContext();

    await link(context, PR);

    const watched = await context.ownerDb.run((tx) =>
      tx.select().from(monitors).where(eq(monitors.chatId, context.chatId)),
    );

    expect(watched).toEqual([]);
  });
});

describe('the 50-link cap', () => {
  it('stops a loop at 50 links', async () => {
    const context = await chatContext();
    await fill(context, 49);

    expect(await link(context, PR)).toEqual({ status: 'success', url: PR });
    expect(await link(context, pr(8))).toEqual({
      status: 'error',
      type: 'limit',
      message: 'This Chat already holds 50 links.',
    });
    expect(await rows(context)).toHaveLength(50);
  });

  it('lets a repeated link succeed at the cap', async () => {
    const context = await chatContext();
    await fill(context, 50);

    expect(await link(context, pr(1000))).toEqual({
      status: 'success',
      url: pr(1000),
    });
  });

  it('leaves exactly 50 links after two concurrent adds at 49', async () => {
    const context = await chatContext();
    await fill(context, 49);

    const add = (n: number) =>
      context.ownerDb.run((tx) =>
        new ChatLinkStore(tx).add(
          { chatId: context.chatId, ownerUserId: context.userId },
          parsePullRequestLink(pr(n))!,
          { origin: 'tool', runId: context.runId },
        ),
      );

    // A table lock that blocks inserts but not reads holds both adds at their
    // insert, so an add that counted without the Chat lock would count 49.
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const tableLocked = new Promise<void>((resolve) => (locked = resolve));

    const blocker = client.begin(async (tx) => {
      await tx`lock table chat_links in share row exclusive mode`;
      locked();
      await released;
    });

    await tableLocked;
    const adds = Promise.all([add(1), add(2)]);

    try {
      const deadline = Date.now() + 10_000;

      while (
        (
          await client<Array<{ waiting: number }>>`
            select count(*)::int as waiting from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`
        )[0].waiting < 2
      ) {
        if (Date.now() > deadline) throw new Error('the adds never waited');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    } finally {
      release();
      await blocker;
    }

    const statuses = (await adds).map(({ status }) => status);

    expect(statuses.toSorted()).toEqual(['created', 'limit']);
    expect(await rows(context)).toHaveLength(50);
  });
});

describe('unlink', () => {
  it('removes a link named with a different spelling', async () => {
    const context = await chatContext();
    await link(context, PR);

    expect(
      await unlink(context, 'https://github.com/Usestead/Stead/pull/7'),
    ).toEqual({ status: 'success', url: PR });
    expect(await rows(context)).toEqual([]);
  });

  it('reports a link the Chat does not have as not_found', async () => {
    const context = await chatContext();
    await link(context, PR);

    expect(await unlink(context, pr(8))).toEqual({
      status: 'error',
      type: 'not_found',
      message: 'No matching Chat link is available.',
    });
    expect(await rows(context)).toHaveLength(1);
  });

  it('refuses an invalid URL', async () => {
    const context = await chatContext();

    expect(
      await unlink(context, 'https://github.com/usestead/stead/issues/7'),
    ).toMatchObject({ status: 'error', type: 'invalid_path' });
  });
});

describe('an archived Chat', () => {
  async function archivedWithMonitor() {
    const context = await chatContext();
    await link(context, PR);

    await context.ownerDb.run((tx) =>
      tx.insert(monitors).values({
        ownerUserId: context.userId,
        chatId: context.chatId,
        sourceKind: 'bash',
        source: 'job://bash-1',
        sourceKey: crypto.randomUUID(),
        state: 'active',
        expiresAt: new Date(Date.now() + 600_000),
      }),
    );
    await archive(context);

    return context;
  }

  const ARCHIVED = {
    status: 'error',
    type: 'archived',
    message: 'This Chat is archived, so its links cannot change.',
  };

  it('refuses a link from a Run that continues after archive', async () => {
    const context = await archivedWithMonitor();

    expect(await link(context, pr(8))).toEqual(ARCHIVED);
    expect(await rows(context)).toHaveLength(1);

    const watched = await context.ownerDb.run((tx) =>
      tx.select().from(monitors).where(eq(monitors.chatId, context.chatId)),
    );

    expect(watched.map(({ state }) => state)).toEqual(['active']);
  });

  it('refuses an unlink', async () => {
    const context = await archivedWithMonitor();

    expect(await unlink(context, PR)).toEqual(ARCHIVED);
    expect(await rows(context)).toHaveLength(1);
  });
});

describe('a Chat the Run owner does not hold', () => {
  it('is not_found and gains no link', async () => {
    const context = await chatContext();
    const other = await chatContext();

    expect(await link({ ...context, chatId: other.chatId }, PR)).toMatchObject({
      status: 'error',
      type: 'not_found',
    });
    expect(await rows(other)).toEqual([]);
  });
});

describe('ChatLinksService', () => {
  function service(context: ToolContext) {
    // No GitHub token: every link lists without status and sends nothing.
    const config = { config: BUILT_IN_DEFAULTS, productUserAgent: 'test' };

    return {
      links: new ChatLinksService(
        tenantDb,
        config,
        compileToolPermissionMap({}, 'chat-links-service-test'),
      ),
      scope: { chatId: context.chatId, ownerUserId: context.userId },
    };
  }

  /** The status and code of the refusal a call throws. */
  async function refusal(call: Promise<unknown>) {
    const thrown: unknown = await call.then(
      () => undefined,
      (error: unknown) => error,
    );

    if (!(thrown instanceof HttpException)) throw new Error('no refusal');

    const body = z.object({ code: z.string() }).safeParse(thrown.getResponse());

    return {
      status: thrown.getStatus(),
      code: body.success ? body.data.code : undefined,
    };
  }

  it('adds an owner link, then answers the same link for another spelling', async () => {
    const context = await chatContext();
    const { links, scope } = service(context);

    const created = await links.add(scope, `${PR}#issuecomment-1`);

    const again = await links.add(
      scope,
      'https://github.com/Usestead/Stead/pull/7',
    );

    expect(created).toMatchObject({
      created: true,
      link: { url: PR, number: 7, origin: 'owner', status: null },
    });
    expect(created.link.createdAt).toBeInstanceOf(Date);
    expect(again).toEqual({ created: false, link: created.link });
    expect(await rows(context)).toEqual([
      expect.objectContaining({ origin: 'owner', runId: null }),
    ]);
  });

  it('lists the links by creation time without status', async () => {
    const context = await chatContext();
    const { links, scope } = service(context);

    await links.add(scope, pr(9));
    await links.add(scope, 'https://github.com/acme/stead/pull/3');

    expect(await links.list(scope)).toMatchObject([
      { url: pr(9), number: 9, status: null },
      { url: 'https://github.com/acme/stead/pull/3', number: 3, status: null },
    ]);
  });

  it('refuses an invalid URL, the 51st link, and an archived Chat with their codes', async () => {
    const context = await chatContext();
    const { links, scope } = service(context);

    expect(await refusal(links.add(scope, `${PR}/files`))).toEqual({
      status: 422,
      code: 'invalid_path',
    });

    await fill(context, 50);

    expect(await refusal(links.add(scope, PR))).toEqual({
      status: 409,
      code: 'limit',
    });

    const [first] = await rows(context);

    await archive(context);

    expect(await refusal(links.add(scope, PR))).toEqual({
      status: 409,
      code: 'archived',
    });
    expect(await refusal(links.remove(scope, first?.id ?? ''))).toEqual({
      status: 409,
      code: 'archived',
    });
    expect(await rows(context)).toHaveLength(50);
  });

  it('removes by id only inside the named Chat', async () => {
    const chatA = await chatContext();
    const { links, scope } = service(chatA);
    const chatB = { ...scope, chatId: (await chatContext()).chatId };
    const { link: added } = await links.add(scope, PR);

    // Another Chat of the same owner holds no such link.
    const otherChat = await tenantDb.runAs(scope.ownerUserId, (tx) =>
      new ChatsRepository(tx).create({
        ownerUserId: scope.ownerUserId,
        title: 'Other',
      }),
    );

    expect(
      await refusal(links.remove({ ...scope, chatId: otherChat.id }, added.id)),
    ).toEqual({ status: 404, code: undefined });
    expect(await rows(chatA)).toHaveLength(1);

    await links.remove(scope, added.id);

    expect(await rows(chatA)).toEqual([]);
    expect(await refusal(links.list(chatB))).toEqual({
      status: 404,
      code: undefined,
    });
  });
});

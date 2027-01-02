import { ConflictException, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { pgErrorCode } from '../../db/pg-error';
import {
  chats,
  externalIdentities,
  telegramBots,
  telegramLinkCodes,
  telegramLinks,
  users,
} from '../../db/schema';
import { TenantDbService, type Db } from '../../db/tenant-db.service';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { startMigratedPostgres } from '../../testing/migrated-postgres';
import { requestsUnderSentry } from '../../testing/sentry-requests';
import {
  startTelegramBotApi,
  TELEGRAM_BOT_ID,
  TELEGRAM_TOKEN,
  type TelegramBotApi,
} from '../../testing/telegram-bot-api';
import { createApiFetch } from '../../web/api-fetch';
import { createTelegramClient } from '../bot-api/client';
import { TelegramLinksRepository } from '../links/telegram-links.repository';
import { TelegramLinksService } from '../links/telegram-links.service';
import { TelegramController } from '../telegram.controller';
import { inChannelLane } from './channel-lane';
import type { OwnerSend } from './owner-message';
import { TelegramPoller } from './poller';
import { TELEGRAM_POLL_QUEUE } from './queues';

let container: Awaited<ReturnType<typeof startMigratedPostgres>>;
let client: Sql;
let tenantDb: TenantDbService;
let api: TelegramBotApi;

/** Telegram account ids are unique in the installation, so each test takes new ones. */
let nextAccount = Date.now();
const newAccount = () => (nextAccount += 1);

beforeAll(async () => {
  container = await startMigratedPostgres();
  client = postgres(container.url, { max: 6 });
  tenantDb = new TenantDbService(drizzle({ client }));
}, 300_000);

afterAll(async () => {
  await client.end();
  await container.stop();
});

beforeEach(async () => {
  api = await startTelegramBotApi();
  await system((tx) => tx.delete(telegramBots));
});

afterEach(() => {
  api.close();
  vi.restoreAllMocks();
});

const system = <T>(work: (tx: Db) => Promise<T>) =>
  drizzle({ client }).transaction((tx) => inChannelLane(tx, () => work(tx)));

function makePoller(send: OwnerSend = { send: vi.fn(), isOpen: vi.fn() }) {
  /** The handler that the poller registers. */
  let handle: (job: { botId: string }) => Promise<void>;

  const queue = {
    enqueue: vi.fn().mockResolvedValue('job'),
    ensureQueue: vi.fn().mockResolvedValue(undefined),
    consume: vi.fn((_queue, handler: typeof handle) => {
      handle = handler;

      return Promise.resolve('consumer');
    }),
    schedule: vi.fn().mockResolvedValue(undefined),
  };

  const poller = new TelegramPoller(
    drizzle({ client }),
    queue,
    {
      id: TELEGRAM_BOT_ID,
      request: async (send) => {
        const session = createApiFetch({
          origin: api.origin,
          userAgent: 'stead/test',
          admitAddress: () => true,
        });

        try {
          return await send(
            createTelegramClient(
              { token: TELEGRAM_TOKEN, apiOrigin: api.origin },
              session.fetch,
            ),
          );
        } finally {
          session.dispose();
        }
      },
    },
    send,
  );

  return { poller, queue, run: (botId: string) => handle({ botId }) };
}

async function newOwner(name = 'Owner') {
  const id = crypto.randomUUID();
  const email = `${id}@example.test`;
  await tenantDb.runAs(id, (tx) =>
    tx.insert(users).values({ id, name, email }),
  );

  const as = <T>(
    work: (links: TelegramLinksRepository, tx: Db) => Promise<T>,
  ) =>
    tenantDb.runAs(id, (tx) => work(new TelegramLinksRepository(tx, id), tx));

  return {
    id,
    email,
    as,
    code: async (now = new Date()) =>
      (await as((links) => links.createCode(now))).code,
    link: () => as((links) => links.find()),
  };
}

/** An owner who linked `account` through the bot. */
async function linkedOwner(poller: TelegramPoller, account = newAccount()) {
  const owner = await newOwner();
  api.receive(account, { text: `/start ${await owner.code()}` });
  await poller.poll();
  api.sent.length = 0;

  return { ...owner, account };
}

const bot = async () =>
  (await system((tx) => tx.select().from(telegramBots)))[0];

describe('the link of a Telegram account', () => {
  it('is made by the person who presses Start, and the bot names the Stead account', async () => {
    const { poller } = makePoller();
    const owner = await newOwner();
    const account = newAccount();
    const code = await owner.code();

    api.receive(account, { text: `/start ${code}` });
    await poller.poll();

    expect(await owner.link()).toMatchObject({
      displayName: '@ann',
      currentChatId: null,
    });
    expect(api.sent).toEqual([
      {
        chatId: String(account),
        text: `This Telegram account is linked to the Stead account ${owner.email}. If that is not your account, send /unlink.`,
      },
    ]);
    expect(
      await owner.as((_links, tx) => tx.select().from(externalIdentities)),
    ).toEqual([
      expect.objectContaining({
        provider: 'telegram',
        externalSubject: String(account),
      }),
    ]);
    // The code was used up.
    expect(
      await owner.as((_links, tx) => tx.select().from(telegramLinkCodes)),
    ).toEqual([]);
  });

  it('stores only the hash of a code', async () => {
    const owner = await newOwner();
    const code = await owner.code();

    const [row] = await owner.as((_links, tx) =>
      tx.select().from(telegramLinkCodes),
    );

    expect(row?.codeHash).toMatch(/^[\da-f]{64}$/u);
    expect(JSON.stringify(row)).not.toContain(code);
  });

  it.each<
    [string, (owner: Awaited<ReturnType<typeof newOwner>>) => Promise<string>]
  >([
    [
      'a code that another account used',
      async (owner) => {
        const code = await owner.code();
        await owner.as((links) => links.takeCode(code, new Date()));

        return code;
      },
    ],
    [
      'an expired code',
      (owner) => owner.code(new Date(Date.now() - 10 * 60_000 - 1)),
    ],
    [
      'a code that a new one replaced',
      async (owner) => {
        const code = await owner.code();
        await owner.code();

        return code;
      },
    ],
    ['a guess', () => Promise.resolve('AAAAAAAAAAAAAAAAAAAAAA')],
  ])('is not made with %s', async (_name, prepare) => {
    const { poller } = makePoller();
    const owner = await newOwner();
    const code = await prepare(owner);

    api.receive(newAccount(), { text: `/start ${code}` });
    await poller.poll();

    expect(await owner.link()).toBeUndefined();
    expect(api.sent).toEqual([
      expect.objectContaining({
        text: 'This link was used or is too old. Get a new link in the settings of Stead.',
      }),
    ]);
  });

  it('works until the last moment of its ten minutes', async () => {
    const { poller } = makePoller();
    const owner = await newOwner();
    const code = await owner.code(new Date(Date.now() - 10 * 60_000 + 30_000));

    api.receive(newAccount(), { text: `/start ${code}` });
    await poller.poll();

    expect(await owner.link()).toBeDefined();
  });

  it('replaces the last link of the owner, whose account is then a stranger', async () => {
    const { poller } = makePoller();
    const owner = await linkedOwner(poller);
    const second = newAccount();

    api.receive(second, {
      text: `/start ${await owner.code()}`,
      from: { id: second, first_name: 'Ann', last_name: 'Other' },
    });
    await poller.poll();

    expect(await owner.link()).toMatchObject({ displayName: 'Ann Other' });
    api.sent.length = 0;
    api.receive(owner.account, { text: '/unlink' });
    await poller.poll();
    expect(await owner.link()).toBeDefined();
    expect(api.sent).toEqual([]);
  });

  it('refuses the account of another owner and keeps the code', async () => {
    const { poller } = makePoller();
    const ownerA = await linkedOwner(poller);
    const ownerB = await newOwner();
    const code = await ownerB.code();

    api.receive(ownerA.account, { text: `/start ${code}` });
    await poller.poll();

    expect(await ownerB.link()).toBeUndefined();
    expect(await ownerA.link()).toBeDefined();
    expect(api.sent[0]?.text).toBe(
      'This Telegram account is linked to another Stead account. Send /unlink here first, then get a new link in the settings of Stead.',
    );

    api.receive(ownerA.account, { text: '/unlink' });
    api.receive(ownerA.account, { text: `/start ${code}` });
    await poller.poll();
    expect(await ownerA.link()).toBeUndefined();
    expect(await ownerB.link()).toBeDefined();
  });

  it('stays when the linked account presses Start again', async () => {
    const { poller } = makePoller();
    const owner = await linkedOwner(poller);

    api.receive(owner.account, { text: '/start' });
    api.receive(owner.account, { text: `/start ${await owner.code()}` });
    await poller.poll();

    expect(await owner.link()).toBeDefined();
    // Nobody else can use that code to replace the link.
    expect(
      await owner.as((_links, tx) => tx.select().from(telegramLinkCodes)),
    ).toEqual([]);
    expect(api.sent.map(({ text }) => text)).toEqual([
      expect.stringContaining(owner.email),
      expect.stringContaining(owner.email),
    ]);
  });

  it('ends with /unlink', async () => {
    const { poller } = makePoller();
    const owner = await linkedOwner(poller);

    api.receive(owner.account, { text: '/unlink' });
    await poller.poll();

    expect(await owner.link()).toBeUndefined();
    expect(
      await owner.as((_links, tx) => tx.select().from(externalIdentities)),
    ).toEqual([]);
    expect(api.sent).toEqual([
      expect.objectContaining({ text: 'The link to Stead is removed.' }),
    ]);
  });

  it.each([
    [{ first_name: 'Ann' }, 'Ann'],
    [{ first_name: 'Ann', last_name: 'Lee' }, 'Ann Lee'],
    [{ first_name: ' ' }, undefined],
  ])(
    'shows the name of an account without a username: %j',
    async (from, name) => {
      const { poller } = makePoller();
      const owner = await newOwner();
      const account = newAccount();

      api.receive(account, {
        text: `/start  ${await owner.code()} `,
        from: { id: account, ...from },
      });
      await poller.poll();

      expect((await owner.link())?.displayName).toBe(name ?? String(account));
    },
  );

  it.each([
    'please /unlink',
    '/unlink now',
    '/unlinked',
    'say /start',
    '/starter',
  ])('does not change with the text %j', async (text) => {
    const { poller } = makePoller();
    const owner = await linkedOwner(poller);

    api.receive(owner.account, { text });
    await poller.poll();

    expect(await owner.link()).toBeDefined();
    expect(JSON.stringify(api.sent)).not.toContain('is linked to');
  });

  it.each(['a /start', '/start'])(
    'needs a command at the start: %s',
    async (command) => {
      const { poller } = makePoller();
      const owner = await newOwner();
      const code = await owner.code();

      api.receive(newAccount(), {
        text:
          command === '/start' ? `/start ${code} more` : `${command} ${code}`,
      });
      await poller.poll();

      expect(await owner.link()).toBeUndefined();
      expect(api.sent).toEqual([]);
    },
  );

  it('takes a code one time', async () => {
    const owner = await newOwner();
    const code = await owner.code();

    const take = (value: string) =>
      owner.as((links) => links.takeCode(value, new Date()));

    expect(await take('another')).toBe(false);
    expect(await take(code)).toBe(true);
    expect(await take(code)).toBe(false);
  });

  it('names an account without an email address by its name', async () => {
    const { poller } = makePoller();
    const owner = await newOwner('Leo');
    await owner.as((_links, tx) =>
      tx.update(users).set({ email: null }).where(eq(users.id, owner.id)),
    );

    api.receive(newAccount(), { text: `/start ${await owner.code()}` });
    await poller.poll();

    expect(api.sent[0]?.text).toContain('the Stead account Leo.');

    // An account can have neither.
    await owner.as((_links, tx) =>
      tx.update(users).set({ name: null }).where(eq(users.id, owner.id)),
    );
    expect(await owner.as((links) => links.accountName())).toBe(
      'without a name',
    );
  });
});

describe('a sender without a link', () => {
  it.each([
    ['a text', { text: 'delete my files' }],
    ['a bare /start', { text: '/start' }],
    ['/unlink', { text: '/unlink' }],
    ['a photo', {}],
  ])('gets no answer to %s, and nothing is stored', async (_name, message) => {
    const { poller } = makePoller();
    const update = api.receive(newAccount(), message);

    await poller.poll();

    expect(api.sent).toEqual([]);
    expect(await bot()).toMatchObject({ nextOffset: update + 1 });
  });

  it('cannot link from a group, a channel, or an update without a sender', async () => {
    const { poller } = makePoller();
    const owner = await newOwner();
    const text = `/start ${await owner.code()}`;
    const account = newAccount();

    api.receive(account, { text, chat: { id: -5, type: 'group' } });
    api.receive(account, { text, from: undefined });
    api.receiveUpdate({ update_id: 200 });
    api.receiveUpdate({ update_id: 201, message: { chat: 'broken' } });
    await poller.poll();

    expect(await owner.link()).toBeUndefined();
    expect(api.sent).toEqual([]);
    expect(await bot()).toMatchObject({ nextOffset: 202, revision: 4 });
  });
});

it('ignores a linked owner who writes in a group', async () => {
  const { poller } = makePoller();
  const owner = await linkedOwner(poller);

  api.receive(owner.account, {
    text: '/unlink',
    chat: { id: -5, type: 'group' },
  });
  await poller.poll();

  expect(await owner.link()).toBeDefined();
  expect(api.sent).toEqual([]);
});

describe('the offset of a bot', () => {
  it('gives each update one effect when two processes hold the same ones', async () => {
    const first = makePoller().poller;
    const second = makePoller().poller;
    await Promise.all([first.poll(), second.poll()]);
    const owners = await Promise.all([newOwner(), newOwner(), newOwner()]);

    for (const owner of owners)
      api.receive(newAccount(), { text: `/start ${await owner.code()}` });

    await Promise.all([first.poll(), second.poll()]);
    // The one that lost can have stopped early, and the next poll goes on.
    await first.poll();

    for (const owner of owners) expect(await owner.link()).toBeDefined();
    expect(api.sent).toHaveLength(3);
    expect(await bot()).toMatchObject({ revision: 3, failures: 0 });
  });

  it('survives a process that stops after the commit', async () => {
    const stopped = makePoller().poller;
    const owner = await linkedOwner(stopped);
    api.receive(owner.account, { text: '/start' });
    await stopped.poll();

    // Telegram still holds the update, because no poll confirmed it.
    await makePoller().poller.poll();

    expect(api.sent).toHaveLength(1);
    expect(await bot()).toMatchObject({ nextOffset: null, revision: 2 });
  });

  it.each([
    [23, 2],
    [25, undefined],
  ])(
    'sends an offset of %i hours ago as %s, because Telegram keeps an update for a day',
    async (hours, sent) => {
      await makePoller().poller.poll();
      await system((tx) =>
        tx.update(telegramBots).set({
          nextOffset: 2,
          offsetStoredAt: new Date(Date.now() - hours * 3_600_000),
        }),
      );
      await makePoller().poller.poll();

      expect(api.polls.at(-1)).toBe(sent);
    },
  );

  it('confirms handled updates one time, so restarted ids are not hidden', async () => {
    const { poller } = makePoller();
    const last = api.receive(newAccount(), { text: 'x' });

    await poller.poll();
    await poller.poll();
    expect(await bot()).toMatchObject({ nextOffset: null });
    api.receiveUpdate({ update_id: 3 });
    await poller.poll();

    expect(api.polls).toEqual([undefined, last + 1, undefined]);
    expect(await bot()).toMatchObject({ nextOffset: 4 });
  });

  it('stays when the poll that carries it fails', async () => {
    const { poller } = makePoller();
    const last = api.receive(newAccount(), { text: 'x' });
    await poller.poll();
    api.refuse('getUpdates', { status: 502 });

    expect(await poller.poll()).toBe(15);
    expect(await bot()).toMatchObject({ nextOffset: last + 1 });
  });

  it('is fenced: a late poller stores no effect', async () => {
    const { poller: late } = makePoller();
    const owner = await newOwner();
    const account = newAccount();
    api.receive(account, { text: `/start ${await owner.code()}` });

    // Another process moves the bot between the read of its row and the effect.
    const takeOver = vi
      .spyOn(TelegramLinksRepository.prototype, 'link')
      .mockImplementationOnce(async function (
        this: TelegramLinksRepository,
        linked,
      ) {
        await system((tx) =>
          tx.update(telegramBots).set({ revision: 50, nextOffset: null }),
        );
        await this.link(linked);
      });

    expect(await late.poll()).toBe(0);
    expect(takeOver).toHaveBeenCalledTimes(2);
    expect(await owner.link()).toBeUndefined();
    expect(api.sent).toEqual([]);
    expect(await bot()).toMatchObject({ revision: 50, failures: 0 });

    await makePoller().poller.poll();
    expect(await owner.link()).toBeDefined();
  });
});

describe('an update that fails', () => {
  const failing = () =>
    vi
      .spyOn(TelegramLinksRepository.prototype, 'unlink')
      .mockRejectedValue(new Error('holds the text'));

  it('is tried three times, then skipped, and the owner hears of it', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    const { poller } = makePoller();
    const owner = await linkedOwner(poller);
    const fails = failing();

    api.receive(owner.account, { text: '/unlink' });
    api.receive(owner.account, { text: '/start' });

    expect(await poller.poll()).toBe(15);
    expect(await poller.poll()).toBe(15);
    expect(api.sent).toEqual([]);
    expect(await bot()).toMatchObject({ failures: 2 });

    expect(await poller.poll()).toBe(0);
    expect(fails).toHaveBeenCalledTimes(3);
    expect(api.sent.map(({ text }) => text)).toEqual([
      'Stead could not accept this message. Send it again later.',
      expect.stringContaining(owner.email),
    ]);
    expect(await bot()).toMatchObject({ failures: 0 });
    expect(log.mock.calls).toEqual(
      [1, 2, 3].map((count) => [
        `A Telegram update failed ${count} of 3 times: Error`,
      ]),
    );
  });

  it('starts its count again after an update that works', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const { poller } = makePoller();
    const owner = await linkedOwner(poller);
    const fails = failing();

    api.receive(owner.account, { text: '/unlink' });
    await poller.poll();
    fails.mockRestore();
    await poller.poll();

    expect(await owner.link()).toBeUndefined();
    expect(await bot()).toMatchObject({ failures: 0 });
  });
});

describe('an answer of the bot', () => {
  it('that Telegram refuses does not hold the next update', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const { poller } = makePoller();
    const owner = await linkedOwner(poller);
    api.refuse('sendMessage', { status: 403 });

    api.receive(owner.account, { text: '/start' });
    api.receive(owner.account, { text: '/unlink' });

    expect(await poller.poll()).toBe(0);
    expect(await owner.link()).toBeUndefined();
    expect(api.sent).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith('Telegram sendMessage failed: forbidden');
  });
});

describe('a request that fails without an answer', () => {
  it('is logged, and the next update is handled', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const { poller } = makePoller();
    const owner = await linkedOwner(poller);

    api.receive(owner.account, { text: '/start' });
    api.receive(owner.account, { text: '/unlink' });
    // Telegram goes away after it gave the updates.
    vi.spyOn(
      TelegramLinksRepository.prototype,
      'accountName',
    ).mockImplementation(() => {
      api.close();

      return Promise.resolve('x');
    });

    expect(await poller.poll()).toBe(0);
    expect(await owner.link()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'Telegram sendMessage failed: unreachable',
    );
  });
});

describe('the channel as an owner sees it', () => {
  const service = (telegram = true) =>
    new TelegramLinksService(tenantDb, {
      config: {
        ...BUILT_IN_DEFAULTS,
        channels: telegram
          ? {
              telegram: {
                token: TELEGRAM_TOKEN,
                botId: TELEGRAM_BOT_ID,
                apiOrigin: api.origin,
              },
            }
          : {},
      },
    });

  it('is not available without a bot', async () => {
    const owner = await newOwner();

    expect(await service(false).read(owner.id)).toEqual({
      available: false,
      botUsername: null,
      link: null,
    });
    await expect(service(false).createCode(owner.id)).rejects.toThrow(
      'The Telegram channel is not ready',
    );
  });

  it('shows and removes a link without a bot', async () => {
    const owner = await linkedOwner(makePoller().poller);

    expect(await service(false).read(owner.id)).toMatchObject({
      available: false,
      link: { displayName: '@ann' },
    });
    await service(false).unlink(owner.id);
    expect(await owner.link()).toBeUndefined();
  });

  it('is not ready before the first answer of Telegram, and stores no code', async () => {
    const owner = await newOwner();

    expect(await service().read(owner.id)).toMatchObject({
      available: true,
      botUsername: null,
    });
    await expect(service().createCode(owner.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(
      await owner.as((_links, tx) => tx.select().from(telegramLinkCodes)),
    ).toEqual([]);
  });

  it('gives a link that the bot accepts, shows it, and removes it', async () => {
    const { poller } = makePoller();
    await poller.poll();
    const owner = await newOwner();
    const { url, expiresAt } = await service().createCode(owner.id);

    expect(url).toMatch(/^https:\/\/t\.me\/stead_test_bot\?start=[\w-]{22}$/u);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
    api.receive(newAccount(), { text: `/start ${url.split('=')[1]}` });
    await poller.poll();
    expect(await service().read(owner.id)).toMatchObject({
      botUsername: 'stead_test_bot',
      link: { displayName: '@ann' },
    });

    const controller = new TelegramController(service());
    await controller.deleteTelegramLink(owner.id);
    expect(await controller.getTelegramChannel(owner.id)).toMatchObject({
      link: null,
    });
  });
});

describe('the poll chain', () => {
  it('waits as long as Telegram asks, and logs a lasting failure one time', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    const { poller } = makePoller();
    const body = { ok: false, parameters: { retry_after: 40 } };
    api.refuse('getUpdates', { status: 429, body });
    api.refuse('getUpdates', { status: 429, body });
    api.refuse('getUpdates', { status: 409 });

    expect(await poller.poll()).toBe(40);
    expect(await poller.poll()).toBe(40);
    expect(await poller.poll()).toBe(15);
    expect(log.mock.calls).toEqual([
      ['Telegram getUpdates failed: rate_limit'],
      ['Telegram getUpdates failed: conflict'],
    ]);
  });

  it('is not ready while Telegram refuses the token', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    const { poller } = makePoller();
    api.refuse('getMe', { status: 401 });

    expect(await poller.poll()).toBe(15);
    expect(log).toHaveBeenCalledWith('Telegram getMe failed: unauthorized');
    expect(await bot()).toBeUndefined();
    expect(api.polls).toEqual([]);

    await poller.poll();
    expect(await bot()).toMatchObject({ username: 'stead_test_bot' });

    // One process reads the name one time.
    api.refuse('getMe', { status: 401 });
    expect(await poller.poll()).toBe(0);
  });

  it('goes on within five minutes after a process stops in a poll', () => {
    // The queue looks for expired jobs each minute, and the cron runs each
    // minute, as the last test of this group asserts.
    const { expireInSeconds = Infinity } = TELEGRAM_POLL_QUEUE.options ?? {};

    expect(expireInSeconds + 60 + 60).toBeLessThanOrEqual(300);
  });

  it('gives each update a trace of its own, and the poll none', async () => {
    const { poller } = makePoller();
    await poller.poll();
    api.receive(newAccount(), { text: '/start' });
    const name = `process ${TELEGRAM_POLL_QUEUE.name}`;

    const reported = await requestsUnderSentry(() =>
      Sentry.startSpan(
        { name, forceTransaction: true, parentSpan: null },
        async () => {
          await poller.poll();
        },
      ),
    );

    expect(reported).toContain('"transaction":"handle telegram update"');
    expect(reported).toContain('"value":"telegram.update"');
    expect(reported).not.toContain(name);
  });

  it('starts at once and enqueues one successor for its own bot, also after an error', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    const { poller, queue, run } = makePoller();
    await poller.start();

    expect(queue.schedule).toHaveBeenCalledWith(
      TELEGRAM_POLL_QUEUE,
      '* * * * *',
      { botId: TELEGRAM_BOT_ID },
      { singletonKey: TELEGRAM_BOT_ID },
    );

    await run('another-bot');
    await run(TELEGRAM_BOT_ID);
    vi.spyOn(poller, 'poll').mockRejectedValueOnce(new Error('x'));
    await run(TELEGRAM_BOT_ID);
    expect(log).toHaveBeenCalledWith('The Telegram poll failed: Error');
    expect(queue.enqueue.mock.calls).toEqual(
      [0, 0, 15].map((startAfter) => [
        TELEGRAM_POLL_QUEUE,
        { botId: TELEGRAM_BOT_ID },
        { startAfter, singletonKey: TELEGRAM_BOT_ID },
      ]),
    );
  });
});

describe('the rows of the channel', () => {
  it('stay with their owner, and the lane reads no more than it needs', async () => {
    const { poller } = makePoller();
    const ownerA = await linkedOwner(poller);
    await ownerA.code();
    const ownerB = await newOwner();
    await ownerB.as((_links, tx) =>
      tx.insert(externalIdentities).values({
        userId: ownerB.id,
        provider: 'discord',
        externalSubject: ownerB.id,
      }),
    );

    const [links, codes, bots] = await ownerB.as(async (_links, tx) => [
      await tx.select().from(telegramLinks),
      await tx.select().from(telegramLinkCodes),
      await tx.select().from(telegramBots),
    ]);

    expect([links, codes, bots]).toEqual([[], [], []]);

    await ownerB.as(async (links_, tx) => {
      await links_.unlink();
      await tx.delete(telegramLinks);
      await tx.delete(telegramLinkCodes);
      await tx.update(telegramLinks).set({ displayName: 'taken' });
    });
    expect(await ownerA.link()).toMatchObject({ displayName: '@ann' });

    const lane = await system(async (tx) => ({
      providers: new Set(
        (await tx.select().from(externalIdentities)).map(
          ({ provider }) => provider,
        ),
      ),
      codes: (await tx.select().from(telegramLinkCodes)).length,
      links: await tx.select().from(telegramLinks),
      chats: await tx.select().from(chats),
      deleted: [
        ...(await tx.delete(externalIdentities).returning()),
        ...(await tx.delete(telegramLinkCodes).returning()),
      ],
      updated: await tx
        .update(externalIdentities)
        .set({ externalSubject: '1' })
        .returning(),
    }));

    expect(lane).toMatchObject({
      providers: new Set(['telegram']),
      links: [],
      chats: [],
      deleted: [],
      updated: [],
    });
    expect(lane.codes).toBeGreaterThan(0);
  });

  it('refuses a link to the identity of another owner', async () => {
    const ownerA = await newOwner();
    const ownerB = await newOwner();

    // Without a link of its own, so only the foreign key can refuse.
    const [identity] = await ownerA.as((_links, tx) =>
      tx
        .insert(externalIdentities)
        .values({
          userId: ownerA.id,
          provider: 'discord',
          externalSubject: ownerA.id,
        })
        .returning(),
    );

    await expect(
      ownerB.as((_links, tx) =>
        tx.insert(telegramLinks).values({
          ownerUserId: ownerB.id,
          identityId: identity?.id ?? '',
          displayName: 'x',
        }),
      ),
    ).rejects.toMatchObject({
      cause: { constraint_name: 'telegram_links_identity_owner_fk' },
    });
  });

  it('names the error of a failed statement, not that of the aborted transaction', async () => {
    await expect(
      system((tx) => tx.execute(sql`select 1 / 0`)),
    ).rejects.toSatisfy((error) => pgErrorCode(error) === '22012');
  });

  it('closes the lane before the transaction of an owner goes on', async () => {
    const owner = await newOwner();
    await system((tx) =>
      tx.insert(telegramBots).values({ id: 'x', username: 'x' }),
    );
    await owner.as(async (_links, tx) => {
      await inChannelLane(tx, () => Promise.resolve());
      expect(await tx.select().from(telegramBots)).toEqual([]);
    });
  });
});

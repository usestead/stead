import type { OwnerSendService } from '../../chats/owner-send.service';
import type { TelegramLink } from '../../db/schema';
import type { Db } from '../../db/tenant-db.service';
import { asDouble } from '../../testing/support';
import type { TelegramLinksRepository } from '../links/telegram-links.repository';
import { acceptOwnerMessage, LinkRemovedError } from './owner-message';

const CHAT = '11111111-1111-4111-8111-111111111111';
const tx = asDouble<Db>({});
const UUID = /^[\da-f-]{36}$/u;

function setup({
  current = CHAT,
  open = true,
  outcome = 'sent',
  linked = true,
}: {
  current?: string | null;
  open?: boolean;
  outcome?: 'sent' | 'waits' | 'refused';
  linked?: boolean;
} = {}) {
  const send = {
    send: vi.fn<OwnerSendService['send']>().mockResolvedValue(outcome),
    isOpen: vi.fn<OwnerSendService['isOpen']>().mockResolvedValue(open),
  };

  const setCurrentChat = vi
    .fn<TelegramLinksRepository['setCurrentChat']>()
    .mockResolvedValue(linked);

  const links = asDouble<TelegramLinksRepository>({
    find: () =>
      Promise.resolve(asDouble<TelegramLink>({ currentChatId: current })),
    setCurrentChat,
  });

  return {
    ...send,
    setCurrentChat,
    accept: (text: string | undefined) =>
      acceptOwnerMessage(tx, { ownerUserId: 'owner', links, text }, send),
    /** The one message that went to a Chat. */
    message: () => send.send.mock.calls[0]?.[1],
  };
}

describe('a message of a linked owner', () => {
  it('goes to the open current Chat, never with the mode bypass', async () => {
    const t = setup();

    expect(await t.accept('Hello')).toBeUndefined();
    expect(t.send).toHaveBeenCalledExactlyOnceWith(tx, {
      ownerUserId: 'owner',
      chatId: CHAT,
      text: 'Hello',
      permissionMode: 'default',
      surface: 'telegram',
    });
    expect(t.isOpen).toHaveBeenCalledWith(tx, CHAT, 'owner');
    expect(t.setCurrentChat).toHaveBeenCalledWith(CHAT);
  });

  it.each([{ current: null }, { open: false }])(
    'goes to a new Chat without an open one: %j',
    async (state) => {
      const t = setup(state);
      await t.accept('Hello');

      const chatId = t.message()?.chatId;
      expect(chatId).toMatch(UUID);
      expect(chatId).not.toBe(CHAT);
      expect(t.setCurrentChat).toHaveBeenCalledWith(chatId);
    },
  );

  it.each([
    ['waits', 'Your message waits for the end of the work in this Chat.', 1],
    [
      'refused',
      'Stead cannot start work with the settings of this Chat. Open Stead to see them.',
      0,
    ],
  ] as const)('says what happened when it %s', async (outcome, text, moves) => {
    const t = setup({ outcome });

    expect(await t.accept('Hello')).toBe(text);
    expect(t.setCurrentChat).toHaveBeenCalledTimes(moves);
  });

  it.each([undefined, '', ' \n '])('reads text only: %j', async (text) => {
    const t = setup();

    expect(await t.accept(text)).toBe('I read text only.');
    expect(t.send).not.toHaveBeenCalled();
  });

  it.each(['/new', '/new  '])('clears the current Chat: %j', async (text) => {
    const t = setup();

    expect(await t.accept(text)).toBe('Your next message starts a new Chat.');
    expect(t.setCurrentChat).toHaveBeenCalledExactlyOnceWith(null);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('starts a new Chat with the text after /new', async () => {
    const t = setup();

    expect(await t.accept('/new  Plan\nthe week ')).toBeUndefined();
    expect(t.message()).toMatchObject({ text: 'Plan\nthe week' });
    expect(t.message()?.chatId).not.toBe(CHAT);
  });

  it.each(['/compact', '/compact keep it', '/rename Plans', '/help', '/help '])(
    'names the commands for %j',
    async (text) => {
      const t = setup();

      expect(await t.accept(text)).toBe(
        'I know three commands: /new starts another Chat, /unlink removes the link to Stead, and /start shows it. Use Stead for everything else.',
      );
      expect(t.send).not.toHaveBeenCalled();
    },
  );

  it.each([
    '/newsletter is broken',
    '/home/leo/app fails',
    '/compactor on',
    'a /new',
  ])('is a text: %j', async (text) => {
    const t = setup();

    expect(await t.accept(text)).toBeUndefined();
    expect(t.message()).toMatchObject({ text });
  });

  it.each(['Hello', '/new'])(
    'does not count when the link is gone: %j',
    async (text) => {
      await expect(
        setup({ linked: false }).accept(text),
      ).rejects.toBeInstanceOf(LinkRemovedError);
    },
  );
});

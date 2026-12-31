import { randomUUID } from 'node:crypto';

import type { OwnerSendService } from '../../chats/owner-send.service';
import type { Db } from '../../db/tenant-db.service';
import type { TelegramLinksRepository } from '../links/telegram-links.repository';
import { BOT_TEXTS } from './bot-texts';

/** The link was removed while the message was handled. */
export class LinkRemovedError extends Error {}

export type OwnerSend = Pick<OwnerSendService, 'send' | 'isOpen'>;

type OwnerMessage = {
  readonly ownerUserId: string;
  readonly links: TelegramLinksRepository;
  /** Undefined for a photo, a voice message, and any other message. */
  readonly text: string | undefined;
};

const NEW_CHAT = /^\/new(?:\s+([\s\S]*))?$/u;

/** A command of the web client, or a message that is only a command. */
const OTHER_COMMAND = /^\/(?:(?:compact|rename)(?:\s|$)|\w+\s*$)/u;

/**
 * What a message of a linked owner does (telegram-channel D5), in the
 * transaction that also moves past its update. Returns what the bot says.
 */
export async function acceptOwnerMessage(
  tx: Db,
  { ownerUserId, links, text }: OwnerMessage,
  send: OwnerSend,
): Promise<string | undefined> {
  if (text === undefined || text.trim() === '') return BOT_TEXTS.textOnly;

  const newChat = NEW_CHAT.exec(text);

  if (newChat) {
    const first = newChat[1]?.trim() ?? '';

    if (first !== '')
      return sendTo(
        tx,
        { ownerUserId, links, text: first, chatId: null },
        send,
      );

    await moveTo(links, null);

    return BOT_TEXTS.newChat;
  }

  if (OTHER_COMMAND.test(text)) return BOT_TEXTS.commands;

  const current = (await links.find())?.currentChatId ?? null;

  const open =
    current !== null && (await send.isOpen(tx, current, ownerUserId));

  return sendTo(
    tx,
    { ownerUserId, links, text, chatId: open ? current : null },
    send,
  );
}

async function sendTo(
  tx: Db,
  {
    ownerUserId,
    links,
    text,
    chatId: current,
  }: OwnerMessage & { text: string; chatId: string | null },
  send: OwnerSend,
): Promise<string | undefined> {
  const chatId = current ?? randomUUID();

  // `bypass` is out of reach here: a phone is easier to lose than a signed-in
  // browser. The configuration always enables `default`.
  const outcome = await send.send(tx, {
    ownerUserId,
    chatId,
    text,
    permissionMode: 'default',
    surface: 'telegram',
  });

  if (outcome === 'refused') return BOT_TEXTS.refused;

  await moveTo(links, chatId);

  return outcome === 'waits' ? BOT_TEXTS.waits : undefined;
}

/** Written after the send, which locks the Chat, so an unlink cannot be missed. */
async function moveTo(
  links: TelegramLinksRepository,
  chatId: string | null,
): Promise<void> {
  if (!(await links.setCurrentChat(chatId))) throw new LinkRemovedError();
}

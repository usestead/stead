import {
  TenantDbService,
  type Db,
  type TenantTransactionExecutor,
} from '../../db/tenant-db.service';
import { retryRunTransaction } from '../../runs/run-transaction';
import type { TelegramMessage, TelegramUpdate } from '../bot-api/client';
import {
  findCodeOwner,
  findLinkedOwner,
  TelegramLinksRepository,
  type TelegramAccount,
} from '../links/telegram-links.repository';
import { advance } from './bot-state';
import { BOT_TEXTS } from './bot-texts';
import { inChannelLane } from './channel-lane';
import {
  acceptOwnerMessage,
  LinkRemovedError,
  type OwnerSend,
} from './owner-message';

/** What the bot says back. It is sent after the commit and never awaited. */
export type BotAnswer = { readonly chatId: string; readonly text: string };

/** The bot row this update moves. */
export type Position = { readonly botId: string; readonly revision: number };

type Sender = {
  readonly account: TelegramAccount;
  readonly text: string | undefined;
  /** The code of a `/start`. */
  readonly code: string | undefined;
  readonly linkedOwner: string | undefined;
  readonly codeOwner: string | undefined;
};

const START_CODE = /^\/start\s+(\S+)\s*$/u;
const START = /^\/start(?:\s|$)/u;
const UNLINK = /^\/unlink\s*$/u;

/**
 * Handles one update: its effect and the move past it commit together, so a
 * crash repeats nothing and loses nothing (telegram-channel D2).
 */
export class TelegramUpdateHandler {
  private readonly tenantDb: TenantDbService;

  constructor(
    private readonly database: TenantTransactionExecutor,
    private readonly send: OwnerSend,
  ) {
    this.tenantDb = new TenantDbService(database);
  }

  async handle(
    update: TelegramUpdate,
    position: Position,
  ): Promise<BotAnswer | undefined> {
    try {
      return await this.handleOnce(update, position);
    } catch (error) {
      if (!(error instanceof LinkRemovedError)) throw error;

      // The sender is a stranger now.
      return this.handleOnce(update, position);
    }
  }

  private async handleOnce(
    update: TelegramUpdate,
    position: Position,
  ): Promise<BotAnswer | undefined> {
    const sender = await this.resolve(update.message);

    const move = (tx: Db) =>
      advance(tx, position.botId, {
        revision: position.revision,
        updateId: update.update_id,
      });

    const text = await retryRunTransaction(() =>
      sender === undefined
        ? this.database.transaction(async (tx) => {
            await move(tx);

            return undefined;
          })
        : this.apply(sender, move),
    );

    return sender === undefined || text === undefined
      ? undefined
      : { chatId: sender.account.id, text };
  }

  /** The owner of the account that sent an update, to tell it of a failure. */
  async answerFailure(update: TelegramUpdate): Promise<BotAnswer | undefined> {
    const sender = await this.resolve(update.message);

    return sender?.linkedOwner === undefined
      ? undefined
      : { chatId: sender.account.id, text: BOT_TEXTS.notAccepted };
  }

  /** Who sent a message in a private chat. Nobody else can start anything. */
  private async resolve(
    message: TelegramMessage | undefined,
  ): Promise<Sender | undefined> {
    // In a private chat the chat id is the account id of the person.
    if (message?.from === undefined || message.chat.type !== 'private')
      return undefined;

    const account = {
      id: String(message.from.id),
      displayName: displayNameOf(message.from),
    };

    const code = START_CODE.exec(message.text ?? '')?.[1];

    return this.database.transaction((tx) =>
      inChannelLane(tx, async () => ({
        account,
        text: message.text,
        code,
        linkedOwner: await findLinkedOwner(tx, account.id),
        codeOwner:
          code === undefined
            ? undefined
            : await findCodeOwner(tx, code, new Date()),
      })),
    );
  }

  private apply(
    sender: Sender,
    move: (tx: Db) => Promise<void>,
  ): Promise<string | undefined> {
    const { code, codeOwner, linkedOwner } = sender;
    const owner = linkedOwner ?? codeOwner;

    // A stranger. Only the person of a link that is too old gets an answer.
    if (owner === undefined)
      return this.database.transaction(async (tx) => {
        await move(tx);

        return code === undefined ? undefined : BOT_TEXTS.codeNotOpen;
      });

    return this.tenantDb.runAs(owner, async (tx) => {
      const links = new TelegramLinksRepository(tx, owner);

      const text =
        linkedOwner === undefined
          ? await acceptLink(links, sender)
          : await this.answerLinked(tx, links, linkedOwner, sender);

      await move(tx);

      return text;
    });
  }

  private async answerLinked(
    tx: Db,
    links: TelegramLinksRepository,
    ownerUserId: string,
    { text, code, codeOwner }: Sender,
  ): Promise<string | undefined> {
    if (UNLINK.test(text ?? '')) {
      await links.unlink();

      return BOT_TEXTS.unlinked;
    }

    if (START.test(text ?? '')) {
      if (codeOwner !== undefined && codeOwner !== ownerUserId)
        return BOT_TEXTS.accountTaken;

      // The code did its work, so nobody else can use it to replace this link.
      if (code !== undefined) await links.takeCode(code, new Date());

      return BOT_TEXTS.linked(await links.accountName());
    }

    return acceptOwnerMessage(tx, { ownerUserId, links, text }, this.send);
  }
}

async function acceptLink(
  links: TelegramLinksRepository,
  { account, code }: Sender,
): Promise<string> {
  if (code === undefined || !(await links.takeCode(code, new Date())))
    return BOT_TEXTS.codeNotOpen;

  await links.link(account);

  return BOT_TEXTS.linked(await links.accountName());
}

function displayNameOf(from: NonNullable<TelegramMessage['from']>): string {
  if (from.username !== undefined) return `@${from.username}`;

  const name = [from.first_name, from.last_name]
    .filter((part) => part !== undefined)
    .join(' ')
    .trim();

  return name === '' ? String(from.id) : name;
}

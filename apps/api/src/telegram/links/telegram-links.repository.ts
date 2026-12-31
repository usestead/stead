import { createHash, randomBytes } from 'node:crypto';

import { and, eq, gt } from 'drizzle-orm';

import {
  externalIdentities,
  telegramLinkCodes,
  telegramLinks,
  users,
  type TelegramLink,
} from '../../db/schema';
import type { Db } from '../../db/tenant-db.service';

const PROVIDER = 'telegram';
const CODE_LIFETIME_MS = 10 * 60_000;

const hashOf = (code: string) =>
  createHash('sha256').update(code).digest('hex');

/** The Telegram account of a sender. */
export type TelegramAccount = {
  readonly id: string;
  readonly displayName: string;
};

/** The owner of a linked Telegram account. Needs the lane of the channel. */
export async function findLinkedOwner(
  tx: Db,
  accountId: string,
): Promise<string | undefined> {
  const [identity] = await tx
    .select({ userId: externalIdentities.userId })
    .from(externalIdentities)
    .where(
      and(
        eq(externalIdentities.provider, PROVIDER),
        eq(externalIdentities.externalSubject, accountId),
      ),
    );

  return identity?.userId;
}

/** The owner of an open code. Needs the lane of the channel. */
export async function findCodeOwner(
  tx: Db,
  code: string,
  now: Date,
): Promise<string | undefined> {
  const [row] = await tx
    .select({ ownerUserId: telegramLinkCodes.ownerUserId })
    .from(telegramLinkCodes)
    .where(
      and(
        eq(telegramLinkCodes.codeHash, hashOf(code)),
        gt(telegramLinkCodes.expiresAt, now),
      ),
    );

  return row?.ownerUserId;
}

/** The link of one owner. Each call runs in a transaction of that owner. */
export class TelegramLinksRepository {
  constructor(
    private readonly tx: Db,
    private readonly ownerUserId: string,
  ) {}

  async find(): Promise<TelegramLink | undefined> {
    const [link] = await this.tx
      .select()
      .from(telegramLinks)
      .where(eq(telegramLinks.ownerUserId, this.ownerUserId));

    return link;
  }

  /** The linked account, and the Chat that its next message goes to. */
  async findAccount(): Promise<
    { accountId: string; currentChatId: string | null } | undefined
  > {
    const [link] = await this.tx
      .select({
        accountId: externalIdentities.externalSubject,
        currentChatId: telegramLinks.currentChatId,
      })
      .from(telegramLinks)
      .innerJoin(
        externalIdentities,
        eq(externalIdentities.id, telegramLinks.identityId),
      )
      .where(eq(telegramLinks.ownerUserId, this.ownerUserId));

    return link;
  }

  /** Open a code, which replaces the last one. Only its hash is stored. */
  async createCode(now: Date): Promise<{ code: string; expiresAt: Date }> {
    const code = randomBytes(16).toString('base64url');
    const expiresAt = new Date(now.getTime() + CODE_LIFETIME_MS);
    const stored = { codeHash: hashOf(code), expiresAt };

    await this.tx
      .insert(telegramLinkCodes)
      .values({ ownerUserId: this.ownerUserId, ...stored })
      .onConflictDoUpdate({
        target: telegramLinkCodes.ownerUserId,
        set: stored,
      });

    return { code, expiresAt };
  }

  /** Use up a code. False when it is not open any more. */
  async takeCode(code: string, now: Date): Promise<boolean> {
    const taken = await this.tx
      .delete(telegramLinkCodes)
      .where(
        and(
          eq(telegramLinkCodes.ownerUserId, this.ownerUserId),
          eq(telegramLinkCodes.codeHash, hashOf(code)),
          gt(telegramLinkCodes.expiresAt, now),
        ),
      )
      .returning({ ownerUserId: telegramLinkCodes.ownerUserId });

    return taken.length > 0;
  }

  /** Link an account in place of the last one. */
  async link(account: TelegramAccount): Promise<void> {
    await this.unlink();

    const [identity] = await this.tx
      .insert(externalIdentities)
      .values({
        userId: this.ownerUserId,
        provider: PROVIDER,
        externalSubject: account.id,
      })
      .returning({ id: externalIdentities.id });

    if (identity === undefined) throw new Error('The identity was not stored.');

    await this.tx.insert(telegramLinks).values({
      ownerUserId: this.ownerUserId,
      identityId: identity.id,
      displayName: account.displayName,
    });
  }

  /** Where the next message goes. False when the link is gone. */
  async setCurrentChat(chatId: string | null): Promise<boolean> {
    const moved = await this.tx
      .update(telegramLinks)
      .set({ currentChatId: chatId })
      .where(eq(telegramLinks.ownerUserId, this.ownerUserId))
      .returning({ ownerUserId: telegramLinks.ownerUserId });

    return moved.length > 0;
  }

  /** Remove the identity, and the link with it. */
  async unlink(): Promise<void> {
    await this.tx
      .delete(externalIdentities)
      .where(
        and(
          eq(externalIdentities.userId, this.ownerUserId),
          eq(externalIdentities.provider, PROVIDER),
        ),
      );
  }

  /** How the bot names the Stead account to the person who linked it. */
  async accountName(): Promise<string> {
    const [user] = await this.tx
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, this.ownerUserId));

    return user?.email ?? user?.name ?? 'without a name';
  }
}

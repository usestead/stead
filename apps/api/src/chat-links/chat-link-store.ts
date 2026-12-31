import { and, asc, count, eq, type SQL } from 'drizzle-orm';

import { ChatsRepository } from '../chats/chats-repository';
import { chatLinks, type ChatLink } from '../db/schema';
import { type Db } from '../db/tenant-db.service';

const MAX_LINKS_PER_CHAT = 50;

type ChatLinkScope = {
  readonly chatId: string;
  readonly ownerUserId: string;
};

/** A parsed link: the first-add spelling and its link key. */
export type ChatLinkTarget = {
  readonly url: string;
  readonly linkKey: string;
};

/** Who adds the link: the `link` tool in a Run, or the owner. */
type ChatLinkAuthor =
  | { readonly origin: 'tool'; readonly runId: string }
  | { readonly origin: 'owner'; readonly runId: null };

type ChatLinkRefusal = 'not_found' | 'archived';

type ChatLinkAddResult =
  | { readonly status: 'created' | 'existing'; readonly link: ChatLink }
  | { readonly status: ChatLinkRefusal | 'limit' };

type ChatLinkRemoveResult =
  | { readonly status: 'removed'; readonly link: ChatLink }
  | { readonly status: ChatLinkRefusal };

/**
 * Chat link writes, each under the Chat row lock (chat-links design D3). The
 * lock serializes adds, so the count is exact, and it reports an archived Chat
 * as `archived`, also to a live Run that continues after archive. It locks
 * `chats` and then `chat_links` and never `runs`.
 */
export class ChatLinkStore {
  constructor(private readonly tx: Db) {}

  async add(
    scope: ChatLinkScope,
    target: ChatLinkTarget,
    author: ChatLinkAuthor,
  ): Promise<ChatLinkAddResult> {
    const refusal = await this.lockChat(scope);

    if (refusal !== undefined) return { status: refusal };

    const existing = await this.find(scope, target.linkKey);

    if (existing !== undefined) return { status: 'existing', link: existing };

    const [{ held }] = await this.tx
      .select({ held: count() })
      .from(chatLinks)
      .where(this.inChat(scope));

    if (held >= MAX_LINKS_PER_CHAT) return { status: 'limit' };

    const [link] = await this.tx
      .insert(chatLinks)
      .values({ ...scope, ...target, ...author })
      .returning();

    return { status: 'created', link };
  }

  /** Removes the link with this link key, as `unlink` names it. */
  remove(scope: ChatLinkScope, linkKey: string): Promise<ChatLinkRemoveResult> {
    return this.removeWhere(scope, eq(chatLinks.linkKey, linkKey));
  }

  /** Removes the link with this id, as the owner names it. */
  removeById(
    scope: ChatLinkScope,
    linkId: string,
  ): Promise<ChatLinkRemoveResult> {
    return this.removeWhere(scope, eq(chatLinks.id, linkId));
  }

  /** The links of the Chat, oldest first, then by id. */
  list(scope: ChatLinkScope): Promise<Array<ChatLink>> {
    return this.tx
      .select()
      .from(chatLinks)
      .where(this.inChat(scope))
      .orderBy(asc(chatLinks.createdAt), asc(chatLinks.id));
  }

  private async removeWhere(
    scope: ChatLinkScope,
    target: SQL,
  ): Promise<ChatLinkRemoveResult> {
    const refusal = await this.lockChat(scope);

    if (refusal !== undefined) return { status: refusal };

    const [link] = await this.tx
      .delete(chatLinks)
      .where(and(this.inChat(scope), target))
      .returning();

    return link === undefined
      ? { status: 'not_found' }
      : { status: 'removed', link };
  }

  private async lockChat(
    scope: ChatLinkScope,
  ): Promise<ChatLinkRefusal | undefined> {
    const chat = await new ChatsRepository(this.tx).lock(
      scope.chatId,
      scope.ownerUserId,
    );

    if (chat === undefined) return 'not_found';

    return chat.archivedAt === null ? undefined : 'archived';
  }

  private async find(
    scope: ChatLinkScope,
    linkKey: string,
  ): Promise<ChatLink | undefined> {
    const [link] = await this.tx
      .select()
      .from(chatLinks)
      .where(and(this.inChat(scope), eq(chatLinks.linkKey, linkKey)));

    return link;
  }

  private inChat(scope: ChatLinkScope) {
    return and(
      eq(chatLinks.chatId, scope.chatId),
      eq(chatLinks.ownerUserId, scope.ownerUserId),
    );
  }
}

/** The Telegram channel: its bot, the links of the owners, and their codes. */

import { sql, type InferSelectModel } from 'drizzle-orm';
import {
  bigint,
  foreignKey,
  integer,
  pgPolicy,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from './auth';
import { timestamptz } from './columns';
import { externalIdentities } from './identity';

const currentUser = sql`current_setting('app.current_user_id', true)`;

/** Set by the channel's own lane, for the updates that have no owner yet. */
const channelIngress = sql`current_setting('app.channel_ingress', true) = 'telegram'`;

/**
 * One configured bot. It has no owner: only the channel's lane reads it, and a
 * tenant query without the marker sees no rows.
 */
export const telegramBots = pgTable(
  'telegram_bots',
  {
    id: text('id').primaryKey(),
    username: text('username').notNull(),
    /**
     * The offset that confirms the last handled update. NULL after a poll
     * carried it: update ids can restart, and an old offset would then hide
     * new updates.
     */
    nextOffset: bigint('next_offset', { mode: 'number' }),
    /** When the offset was stored: after a day it has nothing to confirm. */
    offsetStoredAt: timestamptz('offset_stored_at'),
    /** Moves with each handled update, so a late poller cannot store one. */
    revision: integer('revision').notNull().default(0),
    /** How many times the next update failed. */
    failures: integer('failures').notNull().default(0),
  },
  () => [
    pgPolicy('telegram_bots_channel', {
      for: 'all',
      using: channelIngress,
      withCheck: channelIngress,
    }),
  ],
).enableRLS();

/** The one Telegram account of an owner. The identity holds its Telegram id. */
export const telegramLinks = pgTable(
  'telegram_links',
  {
    ownerUserId: text('owner_user_id').primaryKey(),
    identityId: uuid('identity_id').notNull().unique(),
    /** What Settings shows: the name of the Telegram account at the link. */
    displayName: text('display_name').notNull(),
    /** No foreign key: a Chat that is gone counts as no current Chat. */
    currentChatId: uuid('current_chat_id'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    // The owner is part of the key, so no link names the identity of another.
    foreignKey({
      name: 'telegram_links_identity_owner_fk',
      columns: [t.identityId, t.ownerUserId],
      foreignColumns: [externalIdentities.id, externalIdentities.userId],
    }).onDelete('cascade'),
    pgPolicy('telegram_links_owner', {
      using: sql`owner_user_id = ${currentUser}`,
    }),
  ],
).enableRLS();

export type TelegramLink = InferSelectModel<typeof telegramLinks>;

/** The one open link code of an owner, as a hash. */
export const telegramLinkCodes = pgTable(
  'telegram_link_codes',
  {
    ownerUserId: text('owner_user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull().unique(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  () => [
    pgPolicy('telegram_link_codes_owner', {
      using: sql`owner_user_id = ${currentUser}`,
    }),
    pgPolicy('telegram_link_codes_channel', {
      for: 'select',
      using: channelIngress,
    }),
  ],
).enableRLS();

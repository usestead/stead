import { InferSelectModel, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  json,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { timestamptz } from './columns';
import { type PermissionMode } from './permission-mode';
import { type RunOrigin, type RunStatus, chats } from './chats';

/** Who produced a pending item. */
export type ChatDeliveryProducer = 'owner' | 'job' | 'monitor' | 'chat';

/**
 * How a pending item reaches the Chat. Sends accept only owner modes; `chat` is
 * the mode of a Chat-to-Chat message.
 */
export const chatDeliveryModes = [
  'steer',
  'interrupt',
  'queue',
  'notice',
  'chat',
] as const;

export type ChatDeliveryMode = (typeof chatDeliveryModes)[number];

/**
 * The kinds of a Chat-to-Chat message: the text of a Chat write, a fallback
 * relay of a final reply, and a failure notice.
 */
export const chatMessageKinds = ['written', 'relay', 'failure'] as const;

export type ChatMessageKind = (typeof chatMessageKinds)[number];

/** The statuses of an ended Run that a failure notice reports. */
export type FailureNoticeStatus = Extract<RunStatus, 'failed' | 'expired'>;

export const chatDeliveryStates = [
  'pending',
  'delivered',
  'withdrawn',
] as const;

export type ChatDeliveryState = (typeof chatDeliveryStates)[number];

/**
 * The send settings an item keeps until it becomes a Run (accept-time values).
 * An owner item stores only what the send named; promotion defaults its origin
 * to `owner`. A job item stores the selector, effort, permission mode, and
 * origin of the Run that started it. A Chat-to-Chat message stores only the
 * permission mode of its source Run.
 */
export type ChatDeliverySettings = {
  /** A role (`@fast`) or an exact model id. */
  selector?: string;
  effort?: string;
  permissionMode: PermissionMode;
  /** Origin of the Run whose job/notice this item represents. */
  origin?: RunOrigin;
};

type ChatMessageColumns = Record<
  | 'ownerUserId'
  | 'producer'
  | 'mode'
  | 'parts'
  | 'senderRef'
  | 'writeChainId'
  | 'messageKind'
  | 'messageTitle'
  | 'messageBody'
  | 'sourceRunId'
  | 'writeBack'
  | 'answersDeliveryId'
  | 'replySeq'
  | 'endedRunStatus',
  AnyPgColumn
>;

/** Which fields each kind of a Chat-to-Chat message has, and one answer of each kind. */
function chatMessageConstraints(t: ChatMessageColumns) {
  return [
    // One written message gets at most one fallback relay and one failure notice,
    // in any state, also after the owner withdrew it. The owner comes first, so a
    // row of one owner never blocks a row of another.
    uniqueIndex('chat_deliveries_answer_unique')
      .on(t.ownerUserId, t.answersDeliveryId, t.messageKind)
      .where(sql`${t.answersDeliveryId} is not null`),
    check(
      'chat_deliveries_chat_message',
      sql`case when ${t.producer} = 'chat' then ${t.mode} = 'chat'
          and ${t.parts}::jsonb = '[]'::jsonb and ${t.senderRef} is not null
          and ${t.messageKind} is not null and ${t.sourceRunId} is not null
          and ${t.writeChainId} is not null
          and ${t.messageKind} in ('written', 'relay', 'failure')
          and (${t.messageKind} = 'failure') = (${t.messageBody} is null)
          and (${t.messageKind} = 'written') = (${t.answersDeliveryId} is null)
          and (${t.messageKind} = 'written' or not ${t.writeBack})
          and (${t.messageKind} = 'relay') = (${t.replySeq} is not null)
          and (${t.messageKind} = 'failure') = (${t.endedRunStatus} is not null)
          and (${t.replySeq} is null or ${t.replySeq} > 0)
          and (${t.endedRunStatus} is null or ${t.endedRunStatus} in ('failed', 'expired'))
        else ${t.mode} <> 'chat' and ${t.messageKind} is null
          and ${t.messageTitle} is null and ${t.messageBody} is null and ${t.sourceRunId} is null
          and ${t.answersDeliveryId} is null and not ${t.writeBack} and ${t.replySeq} is null
          and ${t.endedRunStatus} is null end`,
    ),
  ];
}

/**
 * One message that arrived while its Chat had a live Run (run-steering D1).
 * `id` is the client message id, so it is also the id of the user message that
 * a promotion stores. `parts` are the sanitized parts with every file part
 * already resolved to its owner media, as the send stores them. `position`
 * orders the pending items; a later layer moves an item to the head by writing
 * a position below the minimum.
 *
 * NOTE: `.enableRLS()` only emits ENABLE. The migration ALSO issues
 * `FORCE ROW LEVEL SECURITY` (src/db/AGENTS.md P1); re-add FORCE if it is
 * regenerated.
 */
export const chatDeliveries = pgTable(
  'chat_deliveries',
  {
    id: uuid('id').primaryKey(),
    chatId: uuid('chat_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    producer: text('producer').notNull().$type<ChatDeliveryProducer>(),
    senderRef: text('sender_ref'),
    mode: text('mode').notNull().$type<ChatDeliveryMode>(),
    parts: json('parts').$type<Array<unknown>>().notNull(),
    settings: jsonb('settings').$type<ChatDeliverySettings>(),
    state: text('state')
      .notNull()
      .default('pending')
      .$type<ChatDeliveryState>(),
    position: bigint('position', { mode: 'number' })
      .notNull()
      .generatedByDefaultAsIdentity(),
    deliveredMessageId: uuid('delivered_message_id'),
    runId: uuid('run_id'),
    // The write chain of a Chat-to-Chat message, copied from its source Run.
    writeChainId: uuid('write_chain_id'),
    // The fields of a Chat-to-Chat message. The title is the sender Chat's at
    // the write, or null. No foreign key on the source Run or the sender Chat:
    // the owner can delete that Chat while the message is pending.
    messageKind: text('message_kind').$type<ChatMessageKind>(),
    messageTitle: text('message_title'),
    messageBody: text('message_body'),
    sourceRunId: uuid('source_run_id'),
    // Whether a written message is a write back; false on every other item.
    // Recorded at the write, because the owner can delete the Chat that shows it.
    writeBack: boolean('write_back').notNull().default(false),
    // The written message that a fallback relay or a failure notice answers. No
    // foreign key: the owner can delete the Chat that holds that message.
    answersDeliveryId: uuid('answers_delivery_id'),
    // The message sequence of the reply that a fallback relay holds.
    replySeq: bigint('reply_seq', { mode: 'number' }),
    // The status of the Run that a failure notice reports. A copy, because that
    // Run can be gone when the notice reaches a Run.
    endedRunStatus: text('ended_run_status').$type<FailureNoticeStatus>(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    // The owner must be the Chat's owner, as `runs_chat_id_user_id_fk` does.
    foreignKey({
      name: 'chat_deliveries_chat_id_owner_user_id_fk',
      columns: [t.chatId, t.ownerUserId],
      foreignColumns: [chats.id, chats.ownerUserId],
    }).onDelete('cascade'),
    // Serves the Chat FK's cascade and the monitor-trigger check of each Run
    // attempt. The partial indexes below cover neither.
    index('chat_deliveries_chat_idx').on(t.chatId),
    // The pending order of one Chat.
    index('chat_deliveries_chat_pending_idx')
      .on(t.chatId, t.position)
      .where(sql`state = 'pending'`),
    // A job produces at most one notice, including after it was consumed.
    uniqueIndex('chat_deliveries_job_sender_unique')
      .on(t.senderRef)
      .where(sql`${t.producer} = 'job'`),
    // Dispatch and terminal recovery read the notices of one received message.
    index('chat_deliveries_delivered_job_message_idx')
      .on(t.chatId, t.deliveredMessageId, t.position)
      .where(
        sql`${t.producer} = 'job' and ${t.mode} = 'notice' and ${t.state} = 'delivered'`,
      ),
    // Serves the search for a chain's remaining items when a Chat is deleted.
    index('chat_deliveries_write_chain_idx')
      .on(t.writeChainId)
      .where(sql`${t.writeChainId} is not null`),
    check(
      'chat_deliveries_monitor_settings',
      sql`(${t.producer} = 'monitor' and ${t.settings} is null and ${t.mode} = 'notice' and ${t.senderRef} is not null)
        or (${t.producer} <> 'monitor' and ${t.settings} is not null)`,
    ),
    ...chatMessageConstraints(t),
    pgPolicy('chat_deliveries_owner', {
      using: sql`owner_user_id = current_setting('app.current_user_id', true)`,
    }),
  ],
).enableRLS();

export type ChatDelivery = InferSelectModel<typeof chatDeliveries>;

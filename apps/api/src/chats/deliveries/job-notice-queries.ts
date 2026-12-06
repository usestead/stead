import { and, eq, exists, inArray, isNotNull, or, sql } from 'drizzle-orm';

import { chatDeliveries, chatJobs } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';

export function jobNoticeView(db: Db) {
  return db
    .select({
      item: chatDeliveries,
      job: { kind: chatJobs.kind, seq: chatJobs.seq, state: chatJobs.state },
    })
    .from(chatDeliveries)
    .leftJoin(
      chatJobs,
      and(
        eq(chatDeliveries.producer, 'job'),
        jobNoticeReference(),
        eq(chatJobs.chatId, chatDeliveries.chatId),
        eq(chatJobs.ownerUserId, chatDeliveries.ownerUserId),
      ),
    );
}

export function resolvableDeliveryProducer() {
  return or(eq(chatDeliveries.producer, 'owner'), isNotNull(chatJobs.id));
}

export function resolvableJobNotice(
  db: Db,
  chatId: string,
  ownerUserId: string,
  allowOutput: boolean,
) {
  const settled = inArray(chatJobs.state, [
    'succeeded',
    'failed',
    'cancelled',
    'timed_out',
    'lost',
  ]);

  const isOutput = isJobOutputNotice();

  return exists(
    db
      .select({ id: chatJobs.id })
      .from(chatJobs)
      .where(
        and(
          jobNoticeReference(),
          eq(chatJobs.chatId, chatId),
          eq(chatJobs.ownerUserId, ownerUserId),
          allowOutput
            ? or(isOutput, settled)
            : and(sql`not ${isOutput}`, settled),
        ),
      ),
  );
}

function isJobOutputNotice() {
  return sql`split_part(${chatDeliveries.senderRef}, ':', 2) = 'output'`;
}

function jobNoticeReference() {
  const id = sql`case when ${isJobOutputNotice()}
    then split_part(${chatDeliveries.senderRef}, ':', 1)
    else ${chatDeliveries.senderRef} end`;

  return sql`${chatJobs.id} = case when pg_input_is_valid(${id}, 'uuid') then (${id})::uuid end`;
}

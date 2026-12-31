import { drizzle } from 'drizzle-orm/postgres-js';

import { type Db } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import { isDelegatedRun } from './started-by-owner';

const run = { id: 'run-1', userId: 'owner-1' };

describe('isDelegatedRun', () => {
  it('asks for a Run of a subagent that no act of the owner started', async () => {
    const queries: Array<{ sql: string; params: Array<unknown> }> = [];

    const db: Db = drizzle.mock({
      logger: { logQuery: (sql, params) => queries.push({ sql, params }) },
    });

    await isDelegatedRun(db, run).catch(() => null);

    expect(queries).toEqual([
      {
        sql:
          'select "runs"."id" from "runs"' +
          ' inner join "chats" on "runs"."chat_id" = "chats"."id"' +
          ' where (("runs"."id" = $1) and ("runs"."user_id" = $2)' +
          ' and (("chats"."spawned_by_chat_id" is not null))' +
          ' and (not (((("runs"."origin" = $3)' +
          ' and (((("runs"."follow_up_action" is not null))' +
          ' or ("runs"."kind" = $4)' +
          ' or (exists (select "messages"."id" from "run_events"' +
          ' inner join "messages" on "messages"."id"::text' +
          ` = "run_events"."payload"->>'messageId'` +
          ' where (("run_events"."run_id" = "runs"."id")' +
          ' and ("run_events"."event_type" = $5)' +
          ' and ("messages"."chat_id" = "runs"."chat_id")' +
          ' and ("messages"."sender_user_id" = "runs"."user_id")))))))))))',
        params: ['run-1', 'owner-1', 'owner', 'compaction', 'run.created'],
      },
    ]);
  });

  it.each([
    [[{ id: 'run-1' }], true],
    [[], false],
  ])('answers from the row it finds: %j', async (rows, expected) => {
    const steps = {
      from: () => steps,
      innerJoin: () => steps,
      where: () => Promise.resolve(rows),
    };

    const db = asDouble<Db>({ select: () => steps });

    expect(await isDelegatedRun(db, run)).toBe(expected);
  });
});

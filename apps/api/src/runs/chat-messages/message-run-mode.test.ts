import { type Table } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';

import { runs } from '../../db/schema';
import { type PermissionMode } from '../../db/schema/permission-mode';
import { type Db } from '../../db/tenant-db.service';
import { asDouble } from '../../testing/support';
import { latestOwnerMode, messageRunMode } from './message-run-mode';

const ALL: ReadonlyArray<PermissionMode> = ['bypass', 'default', 'read-only'];

describe('messageRunMode', () => {
  it.each<
    [string, source: PermissionMode, accepted: PermissionMode, PermissionMode]
  >([
    [
      'A bypass writer does not raise a default Chat',
      'bypass',
      'default',
      'default',
    ],
    [
      'A default writer does not get the bypass of the recipient Chat',
      'default',
      'bypass',
      'default',
    ],
    ['A read-only Chat stays read-only', 'default', 'read-only', 'read-only'],
    ['Two bypass modes give bypass', 'bypass', 'bypass', 'bypass'],
    ['bypass into read-only', 'bypass', 'read-only', 'read-only'],
    ['read-only into bypass', 'read-only', 'bypass', 'read-only'],
    ['read-only into default', 'read-only', 'default', 'read-only'],
    ['two default modes', 'default', 'default', 'default'],
    ['two read-only modes', 'read-only', 'read-only', 'read-only'],
  ])('%s', (_scenario, source, accepted, expected) => {
    expect(messageRunMode(source, accepted, ALL)).toBe(expected);
  });

  it('A disabled bypass falls to default', () => {
    expect(messageRunMode('bypass', 'bypass', ['default'])).toBe('default');
  });

  it('steps over every disabled mode', () => {
    expect(messageRunMode('bypass', 'bypass', ['read-only'])).toBe('read-only');
  });

  it('A disabled read-only has no lower mode', () => {
    // An enabled higher mode is never taken in its place.
    expect(
      messageRunMode('read-only', 'bypass', ['default', 'bypass']),
    ).toBeUndefined();
  });
});

describe('latestOwnerMode', () => {
  it('reads the latest Run that an act of the owner started', async () => {
    const queries: Array<{ sql: string; params: Array<unknown> }> = [];

    const db: Db = drizzle.mock({
      logger: { logQuery: (sql, params) => queries.push({ sql, params }) },
    });

    await latestOwnerMode(db, {
      chatId: 'chat-1',
      ownerUserId: 'owner-1',
    }).catch(() => null);

    expect(queries).toEqual([
      {
        sql:
          'select "permission_mode" from "runs"' +
          ' where (("runs"."chat_id" = $1) and ("runs"."user_id" = $2)' +
          ' and (((("runs"."origin" = $3)' +
          ' and (((("runs"."follow_up_action" is not null))' +
          ' or ("runs"."kind" = $4)' +
          ' or (exists (select "messages"."id" from "run_events"' +
          ' inner join "messages" on "messages"."id"::text' +
          ` = "run_events"."payload"->>'messageId'` +
          ' where (("run_events"."run_id" = "runs"."id")' +
          ' and ("run_events"."event_type" = $5)' +
          ' and ("messages"."chat_id" = "runs"."chat_id")' +
          ' and ("messages"."sender_user_id" = "runs"."user_id"))))))))))' +
          ' order by "runs"."created_at" desc, "runs"."id" desc limit $6',
        params: ['chat-1', 'owner-1', 'owner', 'compaction', 'run.created', 1],
      },
    ]);
  });

  it.each<[string, Array<object>, Array<object>, PermissionMode | undefined]>([
    ['the mode of that Run', [{ mode: 'bypass' }], [], 'bypass'],
    [
      'the mode of the Run that created a subagent',
      [],
      [{ mode: 'read-only' }],
      'read-only',
    ],
    ['none for another Chat', [], [{ mode: null }], undefined],
    ['none for a Chat that is gone', [], [], undefined],
  ])('answers %s', async (_name, selected, spawned, expected) => {
    const db = asDouble<Db>({
      select: () => queryOf((table) => (table === runs ? selected : spawned)),
    });

    expect(
      await latestOwnerMode(db, { chatId: 'chat-1', ownerUserId: 'owner-1' }),
    ).toBe(expected);
  });
});

/** A query whose rows depend on its table alone. */
function queryOf(rowsOf: (table: Table) => Array<object>) {
  let rows: Array<object> = [];

  const steps = {
    from: (table: Table) => {
      rows = rowsOf(table);

      return steps;
    },
    innerJoin: () => steps,
    where: () => Object.assign(Promise.resolve(rows), steps),
    orderBy: () => steps,
    limit: () => Promise.resolve(rows),
  };

  return steps;
}

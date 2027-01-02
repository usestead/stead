import { drizzle } from 'drizzle-orm/postgres-js';

import type { Run } from '../db/schema';
import type { Db } from '../db/tenant-db.service';
import { asDouble } from '../testing/support';
import * as finalReply from './chat-messages/final-reply';
import { repliesOf } from './run-replies';

const run = asDouble<Run>({ id: 'run-1', chatId: 'chat-1', userId: 'owner' });
const text = (value: string) => ({ type: 'text', text: value });
const call = { type: 'tool-bash', toolCallId: 'c' };

function stored(
  replies: ReadonlyArray<{ parts: Array<object>; status?: string }>,
) {
  const rows = replies.map(({ parts, status = 'completed' }, index) => ({
    seq: (index + 1) * 2,
    parts,
    usage: { runId: 'run-1', status },
  }));

  const steps = {
    from: () => steps,
    innerJoin: () => steps,
    where: () => steps,
    orderBy: () => Promise.resolve(rows),
  };

  return asDouble<Db>({ select: () => steps });
}

const finalIs = (value: { body: string; replySeq: number } | undefined) =>
  vi.spyOn(finalReply, 'finalReplyOf').mockResolvedValue(value);

afterEach(() => vi.restoreAllMocks());

describe('repliesOf', () => {
  it('gives each complete answer before the final reply, in order', async () => {
    finalIs({ body: 'Final', replySeq: 6 });

    expect(
      await repliesOf(
        stored([
          { parts: [call, text('First'), { type: 'data-note' }] },
          { parts: [text('Second'), text('part')] },
          { parts: [text('Final')] },
        ]),
        run,
      ),
    ).toEqual(['First', 'Second\npart', 'Final']);
  });

  it.each([
    ['narration before a tool call', { parts: [text('Let me look'), call] }],
    [
      'narration before a dynamic tool call',
      { parts: [text('Let me look'), { type: 'dynamic-tool' }] },
    ],
    [
      'a reply that an interrupt cut',
      { parts: [text('Half')], status: 'aborted' },
    ],
    [
      'a reply that a failover closed',
      { parts: [text('Half')], status: 'error' },
    ],
    ['a reply without text', { parts: [{ type: 'reasoning', text: 'x' }] }],
    ['a blank reply', { parts: [text(' \n')] }],
  ])('leaves out %s', async (_name, reply) => {
    finalIs({ body: 'Final', replySeq: 4 });

    expect(
      await repliesOf(stored([reply, { parts: [text('Final')] }]), run),
    ).toEqual(['Final']);
  });

  it('gives the complete answers when the last segment said nothing', async () => {
    finalIs(undefined);

    expect(await repliesOf(stored([{ parts: [text('Done')] }]), run)).toEqual([
      'Done',
    ]);
  });

  it('reads the replies of that Run and owner only', async () => {
    finalIs(undefined);
    const queries: Array<{ sql: string; params: Array<unknown> }> = [];

    const db: Db = drizzle.mock({
      logger: { logQuery: (sql, params) => queries.push({ sql, params }) },
    });

    await repliesOf(db, run).catch(() => null);

    expect(queries).toEqual([
      {
        sql:
          'select "messages"."seq", "messages"."parts", "messages"."usage"' +
          ' from "messages" inner join "chats"' +
          ' on "chats"."id" = "messages"."chat_id"' +
          ' where (("messages"."chat_id" = $1) and ("chats"."owner_user_id" = $2)' +
          ' and ("messages"."role" = $3)' +
          ` and ("messages"."usage"->>'runId' = $4))` +
          ' order by "messages"."seq" asc',
        params: ['chat-1', 'owner', 'assistant', 'run-1'],
      },
    ]);
  });
});

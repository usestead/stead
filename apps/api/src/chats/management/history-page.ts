import { type Message } from '../../db/schema';
import { toOwnerHistoryParts } from '../messages/owner-history-parts';

/** An owner history page ends once its parts hold this much. */
export const HISTORY_PAGE_BYTES = 256 * 1024;

/** Rows per read: a heavy page needs few, and must not load all it could hold. */
const HISTORY_BATCH_SIZE = 10;

export type HistoryPage = {
  /** Oldest first. */
  messages: Array<Message>;
  /** Whether the owner can read a message older than the page. */
  hasOlder: boolean;
};

/** Reads the newest rows at or below `maxSeq`, oldest first. */
export type HistoryRowReader = (window: {
  limit: number;
  maxSeq: number | undefined;
}) => Promise<Array<Message>>;

/**
 * One page of whole messages, from `maxSeq` back (`owner-chat-history`). It ends
 * at the message that fills the byte budget. When that message is a reply, the
 * page goes on to the message it answers, because the web finds a turn by that
 * row. `limit` is a hard bound on both.
 */
export async function readHistoryPage(
  readRows: HistoryRowReader,
  window: { limit: number; maxSeq: number | undefined },
): Promise<HistoryPage> {
  const page: Array<Message> = [];
  const isComplete = pageEnd(window.limit);
  let { maxSeq } = window;
  let complete = false;

  for (;;) {
    // A complete page reads one more row, which tells whether it is the last.
    const limit = complete
      ? 1
      : Math.min(HISTORY_BATCH_SIZE, window.limit - page.length);

    const rows = await readRows({ limit, maxSeq });

    for (const row of rows.toReversed()) {
      if (complete) return { messages: page.toReversed(), hasOlder: true };
      page.push(row);
      maxSeq = row.seq - 1;
      complete = isComplete(row);
    }

    if (rows.length < limit) {
      return { messages: page.toReversed(), hasOlder: false };
    }
  }
}

/** Tells, for each next older row, whether the page ends with it. */
function pageEnd(limit: number): (row: Message) => boolean {
  let count = 0;
  let bytes = 0;
  let awaitedId: string | null = null;

  return (row) => {
    const wasFull = bytes >= HISTORY_PAGE_BYTES;
    count += 1;
    bytes += Buffer.byteLength(JSON.stringify(toOwnerHistoryParts(row.parts)));

    if (count >= limit) return true;

    if (wasFull) return row.id === awaitedId;

    if (bytes < HISTORY_PAGE_BYTES) return false;
    awaitedId = row.role === 'assistant' ? row.inReplyTo : null;

    return awaitedId === null;
  };
}

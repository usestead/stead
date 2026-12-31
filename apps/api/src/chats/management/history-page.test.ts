import { type Message } from '../../db/schema';
import {
  HISTORY_PAGE_BYTES,
  readHistoryPage,
  type HistoryPage,
} from './history-page';

/** A row whose parts serialize to exactly `bytes` in the history. */
function row(
  seq: number,
  bytes: number,
  overrides: Partial<Message> = {},
): Message {
  const overhead = JSON.stringify([{ type: 'text', text: '' }]).length;

  return {
    id: `message-${seq}`,
    chatId: 'chat-1',
    seq,
    role: 'user',
    senderUserId: 'owner-1',
    parts: [{ type: 'text', text: 'x'.repeat(Math.max(0, bytes - overhead)) }],
    attachments: [],
    usage: null,
    absorbedThroughSeq: null,
    inReplyTo: null,
    createdAt: new Date('2026-12-31T00:00:00.000Z'),
    revisedAt: null,
    ...overrides,
  };
}

const reply = (seq: number, bytes: number, answers = seq - 1) =>
  row(seq, bytes, {
    role: 'assistant',
    senderUserId: null,
    inReplyTo: `message-${answers}`,
  });

/** A chat's rows behind the reader, and every window that it served. */
function chatOf(rows: ReadonlyArray<Message>) {
  const reads: Array<{ limit: number; maxSeq: number | undefined }> = [];

  return {
    reads,
    read: (window: { limit: number; maxSeq: number | undefined }) => {
      reads.push(window);

      const reachable = rows.filter(
        ({ seq }) => window.maxSeq === undefined || seq <= window.maxSeq,
      );

      return Promise.resolve(reachable.slice(-window.limit));
    },
  };
}

const seqs = (page: HistoryPage) => page.messages.map(({ seq }) => seq);
const newest = (limit: number) => ({ limit, maxSeq: undefined });

describe('readHistoryPage', () => {
  it('ends a page at 256 KiB', () => {
    expect(HISTORY_PAGE_BYTES).toBe(262_144);
  });

  it('returns every row of a light chat, and says that it is all', async () => {
    const chat = chatOf(Array.from({ length: 20 }, (_, at) => row(at + 1, 50)));
    const page = await readHistoryPage(chat.read, newest(40));

    expect(seqs(page)).toEqual(Array.from({ length: 20 }, (_, at) => at + 1));
    expect(page.hasOlder).toBe(false);
  });

  it('knows that a page full by count is the last one', async () => {
    const rows = Array.from({ length: 12 }, (_, at) => row(at + 1, 50));

    await expect(
      readHistoryPage(chatOf(rows).read, newest(12)),
    ).resolves.toMatchObject({ hasOlder: false });
    await expect(
      readHistoryPage(chatOf(rows).read, newest(11)),
    ).resolves.toMatchObject({ hasOlder: true });
  });

  it('returns an empty page for a chat without messages', async () => {
    await expect(readHistoryPage(chatOf([]).read, newest(40))).resolves.toEqual(
      { messages: [], hasOlder: false },
    );
  });

  it('ends exactly at the message that reaches the budget', async () => {
    const half = HISTORY_PAGE_BYTES / 2;
    const rows = [row(1, 50), row(2, half), row(3, half), row(4, half - 1)];

    // 4 + 3 are one byte short of the budget, so 2 still belongs to the page.
    const page = await readHistoryPage(chatOf(rows).read, newest(40));

    expect(seqs(page)).toEqual([2, 3, 4]);
    expect(page.hasOlder).toBe(true);
    expect(
      seqs(await readHistoryPage(chatOf(rows).read, { limit: 40, maxSeq: 3 })),
    ).toEqual([2, 3]);
  });

  it('keeps a reply over the budget with the message that it answers', async () => {
    const rows = [
      row(1, 50),
      reply(2, 50),
      row(3, 50),
      // A checkpoint can lie between a message and its reply.
      row(4, 50, { role: 'checkpoint', absorbedThroughSeq: 2 }),
      reply(5, HISTORY_PAGE_BYTES * 2, 3),
    ];

    const page = await readHistoryPage(chatOf(rows).read, newest(40));

    expect(seqs(page)).toEqual([3, 4, 5]);
    expect(page.hasOlder).toBe(true);
  });

  it('gives the limit priority over the answered message', async () => {
    const rows = [row(1, 50), reply(2, HISTORY_PAGE_BYTES)];
    const page = await readHistoryPage(chatOf(rows).read, newest(1));

    expect(seqs(page)).toEqual([2]);
    expect(page.hasOlder).toBe(true);
  });

  it('counts a tool body as the label that the history returns', async () => {
    const heavy = (seq: number) =>
      row(seq, 0, {
        parts: [
          {
            type: 'tool-read',
            toolCallId: `call-${seq}`,
            state: 'output-available',
            input: { path: 'a.md' },
            output: 'x'.repeat(HISTORY_PAGE_BYTES),
            retainedMedia: { data: 'x'.repeat(HISTORY_PAGE_BYTES) },
          },
        ],
      });

    const page = await readHistoryPage(
      chatOf([heavy(1), heavy(2), heavy(3)]).read,
      newest(40),
    );

    expect(seqs(page)).toEqual([1, 2, 3]);
  });

  it('stops reading rows once the page is full', async () => {
    const chat = chatOf(
      Array.from({ length: 60 }, (_, at) => row(at + 1, HISTORY_PAGE_BYTES)),
    );

    await readHistoryPage(chat.read, newest(40));

    expect(chat.reads).toEqual([{ limit: 10, maxSeq: undefined }]);
  });

  it('reads one more row when the page ends with its batch', async () => {
    const chat = chatOf(Array.from({ length: 60 }, (_, at) => row(at + 1, 50)));

    const page = await readHistoryPage(chat.read, newest(20));

    expect(page.hasOlder).toBe(true);
    expect(chat.reads).toEqual([
      { limit: 10, maxSeq: undefined },
      { limit: 10, maxSeq: 50 },
      { limit: 1, maxSeq: 40 },
    ]);
  });

  it('returns each message once, in order, over any walk', async () => {
    let state = 1231;

    // A linear congruential step: deterministic, so a failure repeats.
    const random = () => {
      state = (state * 48_271) % 2_147_483_647;

      return state / 2_147_483_647;
    };

    for (let round = 0; round < 60; round += 1) {
      const rows: Array<Message> = [];
      const count = Math.floor(random() * 90);

      while (rows.length < count) {
        const seq = rows.length + 1;
        const size = Math.floor(random() ** 4 * HISTORY_PAGE_BYTES * 1.5);
        const answersPrevious = rows.at(-1)?.role === 'user' && random() < 0.8;

        rows.push(answersPrevious ? reply(seq, size) : row(seq, size));
      }

      const limit = 1 + Math.floor(random() * 45);
      const walked: Array<Message> = [];
      let maxSeq: number | undefined;
      let hasOlder = true;

      while (hasOlder) {
        const page = await readHistoryPage(chatOf(rows).read, {
          limit,
          maxSeq,
        });

        expect(page.messages.length).toBeLessThanOrEqual(limit);
        expect(page.messages.length > 0 || rows.length === 0).toBe(true);
        walked.unshift(...page.messages);
        ({ hasOlder } = page);
        maxSeq = (page.messages[0]?.seq ?? 0) - 1;
      }

      expect(walked.map(({ seq }) => seq)).toEqual(rows.map(({ seq }) => seq));
    }
  });
});

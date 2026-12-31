import { is, SQL } from 'drizzle-orm';
import { compileGrepPatterns } from '@workspace/native-file-tools';
import { PgDialect } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { describe, expect, it, vi } from 'vitest';

import type { Db } from '../../db/tenant-db.service';
import type { SearchAdapterCall } from '../../tools/search/core/search-adapter';
import type { QueryEmbedderPort } from '../../search/chat-search-query-embedder';
import { collectCandidatePassages } from './chat-search-adapter-documents';
import { literalChats, queryChats } from './chat-search-adapter-producers';

const CHAT_ID = '00000000-0000-4000-8000-000000000001';
const USER_ID = '00000000-0000-4000-8000-000000000002';
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000003';
const MESSAGE_ID = '00000000-0000-4000-8000-000000000004';

function candidateDocument(id: string, messageId = MESSAGE_ID) {
  return {
    id,
    first_message_id: messageId,
    last_message_id: messageId,
  };
}

function call(
  responses: Array<ReadonlyArray<object>>,
  options: {
    patterns?: ReadonlyArray<string>;
    query?: string;
    deadlineAt?: number;
    bytes?: number | null;
    admit?: (locator: string) => boolean;
    queryEmbedder?: QueryEmbedderPort;
    queries?: Array<SQL>;
  } = {},
): SearchAdapterCall {
  const tx: Db = drizzle.mock();
  vi.spyOn(tx, 'execute').mockImplementation((query) => {
    if (is(query, SQL)) options.queries?.push(query);
    const rows = responses.shift() ?? [];

    return Promise.resolve(rows);
  });

  return {
    context: {
      userId: USER_ID,
      chatId: CHAT_ID,
      configuredCredentials: [],
      ownerDb: {
        run: async <T>(fn: (tx: Db) => Promise<T>): Promise<T> => fn(tx),
      },
      ...(options.queryEmbedder !== undefined && {
        queryEmbedder: options.queryEmbedder,
      }),
    },
    scope: 'chat://',
    index: 0,
    args: {
      patterns: options.patterns ?? [],
      literal: true,
      ignoreCase: false,
      ...(options.query !== undefined && { query: options.query }),
    },
    budget: {
      files: null,
      entries: null,
      bytes: options.bytes ?? null,
      maxFileBytes: null,
      deadlineMs: 10_000,
      limit: 20,
      pageUnits: 20_000,
      fixedReserve: 0,
    },
    deadlineAt: options.deadlineAt ?? Date.now() + 10_000,
    admission: {
      admit: options.admit ?? (() => true),
      allows: () => true,
      refused: 0,
      recordRefusals: () => {},
    },
  };
}

const candidate = {
  chat_id: CHAT_ID,
  title: 'needle in title',
  best_document_id: null,
};

const queryCandidate = {
  id: CHAT_ID,
  title: 'title',
  snippet: 'stored preview',
  updatedAt: new Date('2026-09-15T12:00:00Z'),
  bestDocumentId: DOCUMENT_ID,
  lexicalMatch: true,
};

const vectorOnlyCandidate = { ...queryCandidate, lexicalMatch: false };

const hydratedMessage = {
  message_id: MESSAGE_ID,
  message_chat_id: CHAT_ID,
  message_seq: '1',
  message_role: 'user',
  message_sender_user_id: USER_ID,
  message_parts: [{ type: 'text', text: 'a relevant message 😀' }],
  message_usage: null,
  message_revised_at: null,
  message_created_at: new Date('2026-09-15T12:00:00Z'),
  first_message_id: MESSAGE_ID,
  last_message_id: MESSAGE_ID,
  first_seq: '1',
  last_seq: '1',
  first_message_text_offset: 0,
  last_message_text_offset_exclusive: 21,
};

const vectorEmbedder: QueryEmbedderPort = {
  embedQueryForSearch: () =>
    Promise.resolve({
      vector: [0.25, 0.75],
      modelKey: 'test-model',
    }),
};

describe('chat search adapter producers', () => {
  it('returns an invalid-pattern result without opening a database transaction', async () => {
    const searchCall = call([], {
      patterns: Array.from({ length: 9 }, () => 'needle'),
    });

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      searchCall,
    );

    expect(result).toMatchObject({
      outcome: 'unavailable',
      reason: 'invalid_pattern',
      passages: [],
    });
  });

  it('returns title-only matches with the chat locator and title metadata', async () => {
    const searchCall = call([[], [candidate], []], { patterns: ['needle'] });

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      searchCall,
    );

    expect(result).toEqual({
      outcome: 'indexed',
      passages: [
        {
          locator: `chat://${CHAT_ID}`,
          content: '',
          matches: [],
          item: {
            locator: `chat://${CHAT_ID}`,
            kind: 'chat',
            title: 'needle in title',
          },
        },
      ],
      bytesRead: 0,
    });
    expect(result).not.toHaveProperty('reason');
  });
  it('treats metacharacters in patterns as literal text for chat titles', async () => {
    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [{ ...candidate, title: 'opening [ bracket' }], []], {
        patterns: ['['],
      }),
    );

    expect(result).toMatchObject({
      outcome: 'indexed',
      passages: [
        {
          locator: `chat://${CHAT_ID}`,
          content: '',
          item: { title: 'opening [ bracket' },
        },
      ],
    });
  });
  it('uses the original whitespace pattern for title candidate filtering', async () => {
    const queries: Array<SQL> = [];

    await literalChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [{ ...candidate, title: 'Roadmap  2026' }], []], {
        patterns: ['roadmap  2026'],
        queries,
      }),
    );

    const candidateQuery = queries
      .map((query) => new PgDialect().sqlToQuery(query))
      .find(({ sql }) => sql.includes('FROM chats AS c'));

    expect(candidateQuery?.params).toContain('%roadmap  2026%');
  });

  it('caps unique Chats across literal candidate pages', async () => {
    const firstPage = Array.from({ length: 49 }, (_, index) => ({
      ...candidate,
      chat_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    }));

    const secondPage = Array.from({ length: 50 }, (_, index) => ({
      ...candidate,
      chat_id: `00000000-0000-4000-8000-${String(index + 50).padStart(12, '0')}`,
    }));

    const responses = [
      [],
      firstPage,
      ...Array.from({ length: 49 }, () => []),
      [],
      secondPage,
      ...Array.from({ length: 50 }, () => []),
    ];

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call(responses, { patterns: ['needle'] }),
    );

    expect(result.passages).toHaveLength(50);
    expect(new Set(result.passages.map(({ item }) => item?.locator)).size).toBe(
      50,
    );
  });
  it('keeps whitespace-only patterns as candidates for canonical verification', async () => {
    const queries: Array<SQL> = [];

    await literalChats(
      { chatId: undefined, timeRange: undefined },
      call(
        [
          [],
          [{ ...candidate, title: null, best_document_id: DOCUMENT_ID }],
          [candidateDocument(DOCUMENT_ID)],
          [hydratedMessage],
          [],
          [],
        ],
        { patterns: ['\t'], queries },
      ),
    );

    const statements = queries.map((query) =>
      new PgDialect().sqlToQuery(query),
    );

    const candidateQuery = statements.find(({ sql }) =>
      sql.includes('FROM chats AS c'),
    );

    expect(candidateQuery?.sql.replaceAll(/\s+/gu, ' ')).toContain(
      'AND (true OR true)',
    );
    expect(
      statements.some(({ sql }) =>
        sql.includes('FROM search_chat_documents AS d'),
      ),
    ).toBe(true);
  });

  it('returns literal content passages hydrated from canonical chat messages', async () => {
    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call(
        [
          [],
          [
            {
              ...candidate,
              title: 'relevant title',
              best_document_id: DOCUMENT_ID,
            },
          ],
          [candidateDocument(DOCUMENT_ID)],
          [hydratedMessage],
          [],
          [],
        ],
        {
          patterns: ['relevant'],
        },
      ),
    );

    expect(result).toMatchObject({
      outcome: 'indexed',
      passages: [
        {
          locator: `chat://${CHAT_ID}/1:L1-1`,
          content: 'a relevant message 😀',
          item: { locator: `chat://${CHAT_ID}`, kind: 'chat' },
          header: { role: 'user', timestamp: '2026-09-15T12:00:00.000Z' },
        },
      ],
    });
    expect(result.passages).toHaveLength(1);
    expect(result.bytesRead).toBeGreaterThan(0);
  });

  it('does not emit title-only matches for untitled candidates', async () => {
    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [{ ...candidate, title: null }], []], { patterns: ['needle'] }),
    );

    expect(result.passages).toEqual([]);
  });

  it('does not emit title matches when candidate admission refuses the chat', async () => {
    const admitted: Array<string> = [];

    const searchCall = call([[], [candidate], []], {
      patterns: ['needle'],
      admit: (locator: string) => {
        admitted.push(locator);

        return false;
      },
    });

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      searchCall,
    );

    expect(admitted).toEqual([`chat://${CHAT_ID}`]);
    expect(result.passages).toEqual([]);
    expect(result.bytesRead).toBe(0);
  });

  it('hydrates a canonical message split across projection documents once', async () => {
    const queries: Array<SQL> = [];

    const searchCall = call(
      [
        [],
        [{ ...candidate, title: null, best_document_id: DOCUMENT_ID }],
        [
          candidateDocument(DOCUMENT_ID),
          candidateDocument('00000000-0000-4000-8000-000000000007'),
        ],
        [hydratedMessage],
        [],
      ],
      { patterns: ['relevant'], queries },
    );

    await literalChats({ chatId: undefined, timeRange: undefined }, searchCall);

    const statements = queries.map((query) =>
      new PgDialect().sqlToQuery(query),
    );

    const hydrationQueries = statements.filter(({ sql }) =>
      sql.includes('WITH winning_document'),
    );

    expect(hydrationQueries).toHaveLength(1);
  });
  it('caps passages across all matching documents in one Chat', async () => {
    const documents = Array.from({ length: 22 }, (_, index) => {
      const suffix = String(index + 10).padStart(12, '0');
      const messageId = `00000000-0000-4000-8000-${suffix}`;

      return {
        document: candidateDocument(messageId, messageId),
        message: {
          ...hydratedMessage,
          message_id: messageId,
          message_seq: String(index + 1),
          first_message_id: messageId,
          last_message_id: messageId,
          first_seq: String(index + 1),
          last_seq: String(index + 1),
        },
      };
    });

    const queries: Array<SQL> = [];

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call(
        [
          [],
          [{ ...candidate, title: null, best_document_id: DOCUMENT_ID }],
          documents.map(({ document }) => document),
          ...documents.map(({ message }) => [message]),
        ],
        { patterns: ['relevant'], queries },
      ),
    );

    expect(result.passages).toHaveLength(20);
    expect(result.passages.at(-1)).toMatchObject({ truncated: true });
    expect(
      queries.filter((query) =>
        new PgDialect().sqlToQuery(query).sql.includes('WITH winning_document'),
      ),
    ).toHaveLength(21);
  });

  it('keeps an early matching message when the remaining budget is exhausted', async () => {
    const secondMessageId = '00000000-0000-4000-8000-000000000005';
    const secondDocumentId = '00000000-0000-4000-8000-000000000006';

    const secondMessage = {
      ...hydratedMessage,
      message_id: secondMessageId,
      message_seq: '2',
      message_parts: [{ type: 'text', text: 'a relevant later message' }],
      first_message_id: secondMessageId,
      last_message_id: secondMessageId,
      first_seq: '2',
      last_seq: '2',
    };

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call(
        [
          [],
          [{ ...candidate, title: null, best_document_id: DOCUMENT_ID }],
          [
            candidateDocument(DOCUMENT_ID),
            candidateDocument(secondDocumentId, secondMessageId),
          ],
          [hydratedMessage],
          [secondMessage],
        ],
        { patterns: ['relevant'], bytes: 30 },
      ),
    );

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      `chat://${CHAT_ID}/1:L1-1`,
    ]);
    expect(result.reason).toBe('byte_bound');
  });

  it('stops canonical passage collection at the remaining byte budget', async () => {
    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call(
        [
          [],
          [
            {
              ...candidate,
              title: null,
              best_document_id: DOCUMENT_ID,
            },
          ],
          [candidateDocument(DOCUMENT_ID)],
          [hydratedMessage],
          [],
          [],
        ],
        {
          patterns: ['relevant'],
          bytes: 10,
        },
      ),
    );

    expect(result.reason).toBe('byte_bound');
    expect(result.passages).toEqual([]);
  });
  it('shares the byte budget across canonical Chat candidates', async () => {
    const second = {
      ...candidate,
      chat_id: '00000000-0000-4000-8000-000000000099',
      title: null,
    };

    const secondMessage = {
      ...hydratedMessage,
      message_chat_id: second.chat_id,
    };

    const queries: Array<SQL> = [];

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call(
        [
          [],
          [
            { ...candidate, title: null, best_document_id: DOCUMENT_ID },
            second,
          ],
          [candidateDocument(DOCUMENT_ID)],
          [hydratedMessage],
          [candidateDocument(DOCUMENT_ID, secondMessage.message_id)],
          [secondMessage],
          [],
          [],
        ],
        { patterns: ['relevant'], bytes: 30, queries },
      ),
    );

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      `chat://${CHAT_ID}/1:L1-1`,
    ]);
    expect(result.bytesRead).toBeLessThanOrEqual(30);
    expect(result.reason).toBe('byte_bound');
    expect(
      queries
        .map((query) => new PgDialect().sqlToQuery(query).sql)
        .some((sql) => sql.includes('FROM search_chat_documents AS d')),
    ).toBe(true);
    expect(
      queries
        .map((query) => new PgDialect().sqlToQuery(query).sql)
        .some((sql) =>
          sql.includes('SELECT d.id, d.first_message_id, d.last_message_id'),
        ),
    ).toBe(true);
  });

  it('reports an expired deadline before querying candidate pages', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);

    try {
      const result = await literalChats(
        { chatId: undefined, timeRange: undefined },
        call([], { patterns: ['needle'], deadlineAt: 100 }),
      );

      expect(result).toMatchObject({
        outcome: 'indexed',
        reason: 'deadline',
        passages: [],
      });
    } finally {
      now.mockRestore();
    }
  });
  it('stops collecting document passages at the exact deadline', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);

    const compiled = compileGrepPatterns({
      patterns: ['needle'],
      literal: true,
      ignoreCase: false,
    });

    if (!compiled.ok) throw new Error('test pattern must compile');

    try {
      const queries: Array<SQL> = [];
      const searchCall = call([], { deadlineAt: 100, queries });

      const tx = await searchCall.context.ownerDb.run((transaction) =>
        Promise.resolve(transaction),
      );

      const result = await collectCandidatePassages({
        tx,
        scope: {},
        call: searchCall,
        candidate: { chat_id: CHAT_ID },
        patterns: compiled.compiled,
        maxBytes: 100,
        item: { locator: `chat://${CHAT_ID}`, kind: 'chat' },
        documentIds: [candidateDocument(DOCUMENT_ID)],
      });

      expect(result).toEqual({
        passages: [],
        bytesRead: 0,
        reason: 'deadline',
      });
      expect(queries).toEqual([]);
    } finally {
      now.mockRestore();
    }
  });
  it('checks the deadline between candidate lookup and hydration', async () => {
    const now = vi
      .spyOn(Date, 'now')
      .mockReturnValueOnce(100)
      .mockReturnValueOnce(101)
      .mockReturnValue(100);

    try {
      const result = await literalChats(
        { chatId: undefined, timeRange: undefined },
        call([[], [candidate], []], {
          patterns: ['needle'],
          deadlineAt: 101,
        }),
      );

      expect(result).toMatchObject({
        outcome: 'indexed',
        reason: 'deadline',
        passages: [],
      });
    } finally {
      now.mockRestore();
    }
  });
  it('hydrates a repeated projection document only once', async () => {
    const compiled = compileGrepPatterns({
      patterns: ['relevant'],
      literal: true,
      ignoreCase: false,
    });

    if (!compiled.ok) throw new Error('test pattern must compile');

    const secondMessageId = '00000000-0000-4000-8000-000000000008';

    const overlappingMessage = {
      ...hydratedMessage,
      first_message_id: MESSAGE_ID,
      last_message_id: secondMessageId,
      first_seq: '1',
      last_seq: '2',
    };

    const secondMessage = {
      ...hydratedMessage,
      message_id: secondMessageId,
      message_seq: '2',
      first_message_id: MESSAGE_ID,
      last_message_id: secondMessageId,
      first_seq: '1',
      last_seq: '2',
    };

    const document = {
      ...candidateDocument(DOCUMENT_ID),
      last_message_id: secondMessageId,
    };

    const queries: Array<SQL> = [];
    const searchCall = call([[overlappingMessage, secondMessage]], { queries });

    const tx = await searchCall.context.ownerDb.run((transaction) =>
      Promise.resolve(transaction),
    );

    const result = await collectCandidatePassages({
      tx,
      scope: {},
      call: searchCall,
      candidate: { chat_id: CHAT_ID },
      patterns: compiled.compiled,
      maxBytes: 100,
      item: { locator: `chat://${CHAT_ID}`, kind: 'chat' },
      documentIds: [document, document],
    });

    expect(queries).toHaveLength(1);
    expect(result.passages.map(({ locator }) => locator)).toEqual([
      `chat://${CHAT_ID}/1:L1-1`,
      `chat://${CHAT_ID}/2:L1-1`,
    ]);
  });
  it('hydrates a canonical single message once across distinct documents', async () => {
    const compiled = compileGrepPatterns({
      patterns: ['relevant'],
      literal: true,
      ignoreCase: false,
    });

    if (!compiled.ok) throw new Error('test pattern must compile');

    const queries: Array<SQL> = [];
    const searchCall = call([[hydratedMessage]], { queries });

    const tx = await searchCall.context.ownerDb.run((transaction) =>
      Promise.resolve(transaction),
    );

    const result = await collectCandidatePassages({
      tx,
      scope: {},
      call: searchCall,
      candidate: { chat_id: CHAT_ID },
      patterns: compiled.compiled,
      maxBytes: 100,
      item: { locator: `chat://${CHAT_ID}`, kind: 'chat' },
      documentIds: [
        candidateDocument(DOCUMENT_ID),
        candidateDocument('00000000-0000-4000-8000-000000000007'),
      ],
    });

    expect(queries).toHaveLength(1);
    expect(result.passages.map(({ locator }) => locator)).toEqual([
      `chat://${CHAT_ID}/1:L1-1`,
    ]);
  });
  it('hydrates multi-message documents and filters already-seen messages', async () => {
    const compiled = compileGrepPatterns({
      patterns: ['relevant'],
      literal: true,
      ignoreCase: false,
    });

    if (!compiled.ok) throw new Error('test pattern must compile');

    const secondMessageId = '00000000-0000-4000-8000-000000000008';

    const overlappingMessage = {
      ...hydratedMessage,
      first_message_id: MESSAGE_ID,
      last_message_id: secondMessageId,
      first_seq: '1',
      last_seq: '2',
    };

    const secondMessage = {
      ...hydratedMessage,
      message_id: secondMessageId,
      message_seq: '2',
      first_message_id: MESSAGE_ID,
      last_message_id: secondMessageId,
      first_seq: '1',
      last_seq: '2',
    };

    const queries: Array<SQL> = [];

    const searchCall = call(
      [[hydratedMessage], [overlappingMessage, secondMessage]],
      {
        queries,
      },
    );

    const tx = await searchCall.context.ownerDb.run((transaction) =>
      Promise.resolve(transaction),
    );

    const result = await collectCandidatePassages({
      tx,
      scope: {},
      call: searchCall,
      candidate: { chat_id: CHAT_ID },
      patterns: compiled.compiled,
      maxBytes: 100,
      item: { locator: `chat://${CHAT_ID}`, kind: 'chat' },
      documentIds: [
        candidateDocument(DOCUMENT_ID),
        {
          ...candidateDocument('00000000-0000-4000-8000-000000000009'),
          last_message_id: secondMessageId,
        },
      ],
    });

    expect(queries).toHaveLength(2);
    expect(result.passages.map(({ locator }) => locator)).toEqual([
      `chat://${CHAT_ID}/1:L1-1`,
      `chat://${CHAT_ID}/2:L1-1`,
    ]);
  });
  it('does not truncate a document that exactly fills the passage limit', async () => {
    const compiled = compileGrepPatterns({
      patterns: ['relevant'],
      literal: true,
      ignoreCase: false,
    });

    if (!compiled.ok) throw new Error('test pattern must compile');

    const messages = Array.from({ length: 20 }, (_, index) => {
      const messageId = `00000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`;

      return {
        ...hydratedMessage,
        message_id: messageId,
        message_seq: String(index + 1),
        first_message_id: '00000000-0000-4000-8000-000000000010',
        last_message_id: '00000000-0000-4000-8000-000000000029',
        first_seq: '1',
        last_seq: '20',
      };
    });

    const document = {
      ...candidateDocument(DOCUMENT_ID, messages[0].message_id),
      last_message_id: messages.at(-1)?.message_id ?? MESSAGE_ID,
    };

    const searchCall = call([messages]);

    const tx = await searchCall.context.ownerDb.run((transaction) =>
      Promise.resolve(transaction),
    );

    const result = await collectCandidatePassages({
      tx,
      scope: {},
      call: searchCall,
      candidate: { chat_id: CHAT_ID },
      patterns: compiled.compiled,
      maxBytes: 10_000,
      item: { locator: `chat://${CHAT_ID}`, kind: 'chat' },
      documentIds: [document],
    });

    expect(result.passages).toHaveLength(20);
    expect(result.passages.at(-1)).not.toHaveProperty('truncated');
    expect(result.reason).toBeUndefined();
  });

  it('reports a zero-byte budget before querying candidate pages', async () => {
    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call([], { patterns: ['needle'], bytes: 0 }),
    );

    expect(result).toMatchObject({
      outcome: 'indexed',
      reason: 'byte_bound',
      passages: [],
    });
  });
  it('stops document hydration after the byte budget is exhausted', async () => {
    const compiled = compileGrepPatterns({
      patterns: ['relevant'],
      literal: true,
      ignoreCase: false,
    });

    if (!compiled.ok) throw new Error('test pattern must compile');

    const secondMessage = {
      ...hydratedMessage,
      message_id: '00000000-0000-4000-8000-000000000008',
      message_seq: '2',
      first_message_id: '00000000-0000-4000-8000-000000000008',
      last_message_id: '00000000-0000-4000-8000-000000000008',
      first_seq: '2',
      last_seq: '2',
    };

    const queries: Array<SQL> = [];
    const searchCall = call([[hydratedMessage], [secondMessage]], { queries });

    const tx = await searchCall.context.ownerDb.run((transaction) =>
      Promise.resolve(transaction),
    );

    const result = await collectCandidatePassages({
      tx,
      scope: {},
      call: searchCall,
      candidate: { chat_id: CHAT_ID },
      patterns: compiled.compiled,
      maxBytes: 0,
      item: { locator: `chat://${CHAT_ID}`, kind: 'chat' },
      documentIds: [
        candidateDocument(DOCUMENT_ID),
        candidateDocument(
          '00000000-0000-4000-8000-000000000009',
          secondMessage.message_id,
        ),
      ],
    });

    expect(result.reason).toBe('byte_bound');
    expect(queries).toHaveLength(1);
  });

  it('returns a full empty query result when no query embedder is configured', async () => {
    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call([[], []], { query: 'needle' }),
    );

    expect(result).toEqual({ outcome: 'full', passages: [] });
  });

  it('does not hydrate or return a candidate refused by admission', async () => {
    const admitted: Array<string> = [];

    const searchCall = call(
      [[], [queryCandidate], [hydratedMessage], [{ line_id: 0 }]],
      {
        query: 'relevant',
        admit: (locator: string) => {
          admitted.push(locator);

          return false;
        },
      },
    );

    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      searchCall,
    );

    expect(result).toEqual({ outcome: 'full', passages: [] });
    expect(admitted).toEqual([`chat://${CHAT_ID}`]);
  });

  it('returns title-only query matches without a fabricated message passage', async () => {
    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [{ ...queryCandidate, bestDocumentId: null }]], {
        query: 'title',
      }),
    );

    expect(result).toEqual({
      outcome: 'full',
      passages: [
        {
          locator: `chat://${CHAT_ID}`,
          content: '',
          matches: [],
          item: { locator: `chat://${CHAT_ID}`, kind: 'chat', title: 'title' },
        },
      ],
    });
  });
  it('passes Chat and time-window filters to the query index', async () => {
    const queries: Array<SQL> = [];
    const after = new Date('2026-09-01T00:00:00Z');
    const before = new Date('2026-10-01T00:00:00Z');

    await queryChats(
      {
        chatId: CHAT_ID,
        timeRange: { after, before, constraint: 'required' },
      },
      call([[], []], { query: 'needle', queries }),
    );

    const searchQuery = queries
      .map((query) => new PgDialect().sqlToQuery(query))
      .find(({ sql }) => sql.includes('SELECT'));

    expect(searchQuery?.params).toContain(CHAT_ID);
    expect(searchQuery?.params).toContain(after.toISOString());
    expect(searchQuery?.params).toContain(before.toISOString());
  });
  it('omits empty optional SQL filters from unscoped literal searches', async () => {
    const queries: Array<SQL> = [];

    await literalChats(
      { chatId: undefined, timeRange: undefined },
      call([[], []], { patterns: ['needle'], queries }),
    );

    const candidateQuery = queries
      .map((query) => new PgDialect().sqlToQuery(query))
      .find(({ sql }) => sql.includes('FROM chats AS c'));

    expect(candidateQuery?.sql).not.toContain('Stryker was here!');
    expect(candidateQuery?.sql).not.toContain('m.created_at >=');
    expect(candidateQuery?.sql).not.toContain('m.created_at <');
    expect(candidateQuery?.sql).not.toContain('c.id =');
  });
  it('builds scoped literal queries with eligibility and escaped-pattern clauses', async () => {
    const queries: Array<SQL> = [];
    const after = new Date('2026-09-01T00:00:00Z');
    const before = new Date('2026-10-01T00:00:00Z');

    await literalChats(
      {
        chatId: CHAT_ID,
        timeRange: { after, before, constraint: 'required' },
      },
      call([[], []], {
        patterns: ['Fi_Rst', 'second', '100%_ready\\'],
        queries,
      }),
    );

    const statements = queries.map((query) =>
      new PgDialect().sqlToQuery(query),
    );

    expect(statements[0]?.sql).toBe('SET LOCAL statement_timeout = 3000');

    const query = statements.find(({ sql }) => sql.includes('FROM chats AS c'));
    expect(query?.sql).toContain('"m".role');
    expect(query?.sql.replaceAll(/\s+/gu, ' ')).toContain(
      'WHERE m.chat_id = c.id AND (',
    );
    expect(query?.sql).toContain('m.created_at >=');
    expect(query?.sql).toContain('m.created_at <');
    expect(query?.sql).toContain('c.id =');
    expect(query?.params).toContain(CHAT_ID);
    expect(query?.sql.match(/ILIKE/gu)).toHaveLength(9);
    expect(query?.sql.match(/ESCAPE E/gu)).toHaveLength(9);
    expect(query?.sql).toContain(
      '(d.normalized_content || d_next.normalized_content)',
    );
    expect(query?.sql).toContain(
      'd_next.first_message_text_offset = d.last_message_text_offset_exclusive',
    );
    expect(query?.sql.match(/ OR c\.title ILIKE/gu)).toHaveLength(2);
    expect(query?.params).toContain(after.toISOString());
    expect(query?.params).toContain(before.toISOString());
    expect(query?.params).toContain(String.raw`%Fi\_Rst%`);
    expect(query?.params).toContain(String.raw`%fi\_rst%`);
    expect(query?.params).toContain('%second%');
    expect(query?.params).toContain(String.raw`%100\%\_ready\\%`);
  });

  it('uses broad SQL predicates when normalized literal patterns are empty', async () => {
    const queries: Array<SQL> = [];

    await literalChats(
      { chatId: undefined, timeRange: undefined },
      call([[], []], { patterns: ['   '], queries }),
    );

    const query = queries
      .map((statement) => new PgDialect().sqlToQuery(statement))
      .find(({ sql }) => sql.includes('FROM chats AS c'));

    expect(query?.sql.replaceAll(/\s+/gu, ' ')).toContain('AND (true OR true)');
  });

  it('does not duplicate a stored snippet when canonical preview has no match', async () => {
    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call(
        [
          [],
          [{ ...queryCandidate, snippet: 'stored preview' }],
          [hydratedMessage],
          [],
        ],
        {
          query: 'absent phrase',
        },
      ),
    );

    expect(result.passages).toEqual([]);
  });

  it('returns a canonical vector-fallback passage when no lexical preview matches', async () => {
    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [vectorOnlyCandidate], [hydratedMessage], []], {
        query: 'absent phrase',
        queryEmbedder: vectorEmbedder,
      }),
    );

    expect(result).toMatchObject({
      outcome: 'full',
      passages: [
        {
          locator: `chat://${CHAT_ID}/1:L1-1`,
          content: 'a relevant message 😀',
          item: { locator: `chat://${CHAT_ID}`, kind: 'chat', title: 'title' },
          header: { role: 'user', timestamp: '2026-09-15T12:00:00.000Z' },
        },
      ],
    });
  });

  it('excludes canonical vector fallback messages outside the requested time range', async () => {
    const result = await queryChats(
      {
        chatId: undefined,
        timeRange: {
          after: new Date('2026-10-01T00:00:00Z'),
          constraint: 'required',
        },
      },
      call([[], [vectorOnlyCandidate], [hydratedMessage]], {
        query: 'absent phrase',
        queryEmbedder: vectorEmbedder,
      }),
    );

    expect(result).toEqual({ outcome: 'full', passages: [] });
  });
  it('includes a canonical fallback message at the inclusive lower range boundary', async () => {
    const result = await queryChats(
      {
        chatId: undefined,
        timeRange: {
          after: new Date('2026-09-15T12:00:00Z'),
          constraint: 'required',
        },
      },
      call([[], [vectorOnlyCandidate], [hydratedMessage], []], {
        query: 'absent phrase',
        queryEmbedder: vectorEmbedder,
      }),
    );

    expect(result.passages).toHaveLength(1);
  });

  it('excludes a canonical fallback message at the exclusive upper range boundary', async () => {
    const result = await queryChats(
      {
        chatId: undefined,
        timeRange: {
          before: new Date('2026-09-15T12:00:00Z'),
          constraint: 'required',
        },
      },
      call([[], [vectorOnlyCandidate], [hydratedMessage]], {
        query: 'absent phrase',
        queryEmbedder: vectorEmbedder,
      }),
    );

    expect(result.passages).toEqual([]);
  });
  it('uses the canonical message line count in vector-fallback locators', async () => {
    const multilineMessage = {
      ...hydratedMessage,
      message_parts: [{ type: 'text', text: 'first\nsecond' }],
      last_message_text_offset_exclusive: 12,
    };

    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [vectorOnlyCandidate], [multilineMessage]], {
        query: 'absent phrase',
        queryEmbedder: vectorEmbedder,
      }),
    );

    expect(result.passages[0]?.locator).toBe(`chat://${CHAT_ID}/1:L1-2`);
  });
  it('uses the hydrated source window and matching line for vector fallback', async () => {
    const text = 'prefix\nchunk 😀\nsuffix';

    const start = 'prefix\n'.length;

    const end = start + 'chunk 😀'.length;

    const sourceWindowMessage = {
      ...hydratedMessage,
      message_parts: [{ type: 'text', text }],
      first_message_text_offset: start,
      last_message_text_offset_exclusive: end,
    };

    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [vectorOnlyCandidate], [sourceWindowMessage]], {
        query: 'absent phrase',
        queryEmbedder: vectorEmbedder,
      }),
    );

    expect(result.passages).toMatchObject([
      {
        locator: `chat://${CHAT_ID}/1:L2-2`,
        content: 'chunk 😀',
      },
    ]);
  });

  it('omits a vector winner when its original first-message anchor is outside the range', async () => {
    const secondMessageId = '00000000-0000-4000-8000-000000000005';

    const first = {
      ...hydratedMessage,
      message_created_at: new Date('2026-08-31T23:59:59Z'),
      last_message_id: secondMessageId,
      last_seq: '2',
      last_message_text_offset_exclusive: 21,
    };

    const second = {
      ...hydratedMessage,
      message_id: secondMessageId,
      message_seq: '2',
      message_created_at: new Date('2026-09-15T12:00:00Z'),
      first_message_id: MESSAGE_ID,
      last_message_id: secondMessageId,
      first_seq: '1',
      last_seq: '2',
      first_message_text_offset: 0,
      last_message_text_offset_exclusive: 21,
    };

    const result = await queryChats(
      {
        chatId: undefined,
        timeRange: {
          after: new Date('2026-09-01T00:00:00Z'),
          constraint: 'required',
        },
      },
      call([[], [vectorOnlyCandidate], [first, second]], {
        query: 'absent phrase',
        queryEmbedder: vectorEmbedder,
      }),
    );

    expect(result.passages).toEqual([]);
  });

  it('clips vector-fallback content at a Unicode code-point boundary', async () => {
    const text = '😀'.repeat(501);

    const longMessage = {
      ...hydratedMessage,
      message_parts: [{ type: 'text', text }],
      last_message_text_offset_exclusive: text.length,
    };

    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [vectorOnlyCandidate], [longMessage]], {
        query: 'absent phrase',
        queryEmbedder: vectorEmbedder,
      }),
    );

    expect(Array.from(result.passages[0]?.content ?? '')).toEqual(
      Array.from(text).slice(0, 500),
    );
  });

  it('reports the embedder fallback while keeping lexical query results usable', async () => {
    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call([[], []], {
        query: 'needle',
        queryEmbedder: {
          embedQueryForSearch: () =>
            Promise.resolve({ fallback: 'provider_error' }),
        },
      }),
    );

    expect(result).toEqual({
      outcome: 'degraded',
      reason: 'provider_error',
      passages: [],
    });
  });
  it('deduplicates repeated title passages for one Chat', async () => {
    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [candidate, candidate], [], []], { patterns: ['needle'] }),
    );

    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]?.locator).toBe(`chat://${CHAT_ID}`);
  });
  it('continues to later candidate pages when a page has fewer than the limit', async () => {
    const queries: Array<SQL> = [];

    const first = { ...candidate, title: 'needle' };

    const second = {
      ...candidate,
      chat_id: '00000000-0000-4000-8000-000000000099',
      title: 'needle',
    };

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [first], [], [], [second], [], [], []], {
        patterns: ['needle'],
        queries,
      }),
    );

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      `chat://${CHAT_ID}`,
      `chat://${second.chat_id}`,
    ]);
    const dialect = new PgDialect();

    const candidateQueries = queries.flatMap((query) => {
      const compiled = dialect.sqlToQuery(query);

      return compiled.sql.includes('LIMIT') ? [compiled] : [];
    });

    expect(candidateQueries.map(({ params }) => params.at(-1))).toEqual([
      0, 50, 100,
    ]);
  });

  it('stops candidate paging after the per-call Chat limit', async () => {
    const candidates = Array.from({ length: 50 }, (_, index) => ({
      ...candidate,
      chat_id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`,
      title: 'needle',
    }));

    const beyondLimit = {
      ...candidate,
      chat_id: '00000000-0000-4000-8000-000000000099',
      title: 'needle',
    };

    const responses = [
      [],
      candidates,
      ...Array.from({ length: 50 }, () => []),
      [],
      [beyondLimit],
      [],
    ];

    const queries: Array<SQL> = [];

    const result = await literalChats(
      { chatId: undefined, timeRange: undefined },
      call(responses, { patterns: ['needle'], queries }),
    );

    expect(result.passages).toHaveLength(50);
    expect(result.passages.at(-1)?.locator).toBe(
      `chat://${candidates.at(-1)?.chat_id}`,
    );

    const candidateQueries = queries.flatMap((query) => {
      const compiled = new PgDialect().sqlToQuery(query);

      return compiled.sql.includes('LIMIT') ? [compiled] : [];
    });

    expect(candidateQueries.map(({ params }) => params.at(-1))).toEqual([0]);
  });

  it('returns a canonical preview passage when its text matches the query', async () => {
    const result = await queryChats(
      { chatId: undefined, timeRange: undefined },
      call([[], [queryCandidate], [hydratedMessage], [{ line_id: 0 }]], {
        query: 'relevant',
      }),
    );

    expect(result.passages).toMatchObject([
      {
        locator: `chat://${CHAT_ID}/1:L1-1`,
        content: 'a relevant message 😀',
        item: { locator: `chat://${CHAT_ID}`, kind: 'chat', title: 'title' },
        header: { role: 'user', timestamp: '2026-09-15T12:00:00.000Z' },
      },
    ]);
  });

  it.each([
    [undefined, true],
    [CHAT_ID, false],
  ])(
    'leaves subagents out unless the scope names one Chat: %s',
    async (chatId, excluded) => {
      const queries: Array<SQL> = [];

      await literalChats(
        { chatId, timeRange: undefined },
        call([[], [], []], { patterns: ['relevant'], queries }),
      );

      const candidates = queries.flatMap((query) => {
        const { sql: statement } = new PgDialect().sqlToQuery(query);

        return statement.includes('c.owner_user_id') ? [statement] : [];
      });

      expect(candidates).not.toHaveLength(0);
      expect(
        candidates.some((statement) =>
          statement.includes('c.spawned_by_chat_id IS NULL'),
        ),
      ).toBe(excluded);
    },
  );
});

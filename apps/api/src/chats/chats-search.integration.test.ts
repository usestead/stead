/**
 * Hybrid chat search (`ChatsRepository.searchByOwner`) over the derived
 * `search_chat_documents` projection on a live DB (RLS), phase 1 of #194 (#195):
 * - matches by TITLE (live over chats) and by USER/ASSISTANT message CONTENT
 *   (via the projection), FTS + trigram fused by RRF, with a highlighted snippet;
 * - case-insensitive end-to-end incl. non-ASCII (Cyrillic) — fixes #171;
 * - typo/partial-word matches via the trigram leg;
 * - EXCLUDES system/tool/checkpoint content from matches + snippets (no prompt,
 *   tool, or summary leak);
 * - blank/whitespace → []; wildcard chars escaped (no full-table dump);
 * - an untitled chat can still match by content (title: null in the result);
 * - cross-tenant chats never match, and another user's PUBLIC chat never matches;
 * - both search tables are FORCE ROW LEVEL SECURITY.
 *
 * Because retrieval now reads the projection, each seeded chat is reindexed via
 * SearchIndexService before searching. TEST_DATABASE_URL-gated; run by test:integration.
 */

/* eslint-disable @typescript-eslint/no-unsafe-return */

import { drizzle } from 'drizzle-orm/postgres-js';
import { type Sql } from 'postgres';
import { and, eq, sql } from 'drizzle-orm';

import * as schema from '../db/schema';
import {
  TenantDbService,
  bindOwnerRunner,
  type Db,
} from '../db/tenant-db.service';
import { SearchIndexService } from '../search/search-index.service';
import { type ToolContext } from '../tools/types';
import type {
  SearchAdapterCall,
  SearchProducerResult,
} from '../tools/search/core/search-adapter';
import { producerErrorReason } from '../tools/search/core/grep-producer-segment';
import { CHAT_SEARCH_ADAPTER } from './search-adapter/chat-search-adapter';
import { ChatsRepository, MessagesRepository } from './chats-repository';
import { createCompactionCheckpointPart } from './context-item-producers';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];
const describeIfDb = TEST_DB_URL ? describe : describe.skip;

type SqlClient = Sql;

const text = (t: string) => [{ type: 'text', text: t }];

describeIfDb('chat search — searchByOwner (hybrid projection)', () => {
  let sqlClient: SqlClient;
  let db: Db;
  let tenantDb: TenantDbService;
  let indexService: SearchIndexService;
  let a: string;
  let b: string;
  let controlProjectionChat: string;
  let titleOnlyChat: string;
  let literalOldChat: string;
  let dateRangeChat: string;
  let foreignLiteralChat: string;
  let canonicalMultilineChat: string;
  let rangeWithOldFirstChat: string;
  let casePageMatchChat: string;
  let multiChunkChat: string;
  const owned: Array<{ id: string; owner: string }> = [];

  const search = (userId: string, q: string, limit = 20) =>
    tenantDb.runAs(userId, (tx) =>
      new ChatsRepository(tx).searchByOwner(userId, q, { limit }),
    );

  async function seedChat(
    owner: string,
    title: string | null,
    msgs: Array<{
      role: 'user' | 'assistant' | 'system' | 'tool';
      text?: string;
      parts?: Array<unknown>;
    }>,
  ): Promise<string> {
    const id = crypto.randomUUID();
    await tenantDb.runAs(owner, async (tx) => {
      const chats = new ChatsRepository(tx);
      const messages = new MessagesRepository(tx);

      const createInput: Parameters<typeof chats.createIfAbsent>[0] = {
        id,
        ownerUserId: owner,
      };

      if (title !== null) createInput.title = title;
      await chats.createIfAbsent(createInput);

      for (const m of msgs) {
        await messages.create({
          chatId: id,
          role: m.role,
          senderUserId: m.role === 'user' ? owner : null,
          parts: m.parts ?? text(m.text ?? ''),
        });
      }
    });
    owned.push({ id, owner });

    return id;
  }

  function literalCall(
    userId: string,
    scope: string,
    patterns: ReadonlyArray<string>,
    admit: (locator: string) => boolean = () => true,
  ): SearchAdapterCall {
    const context: ToolContext = {
      userId,
      chatId: owned[0]?.id ?? '',
      configuredCredentials: [],
      ownerDb: bindOwnerRunner(tenantDb, userId),
    };

    return {
      context,
      scope,
      index: 0,
      args: { patterns, literal: true, ignoreCase: false },
      budget: {
        files: null,
        entries: null,
        bytes: null,
        maxFileBytes: null,
        deadlineMs: 10_000,
        limit: 20,
        pageUnits: 20_000,
        fixedReserve: 0,
      },
      deadlineAt: Date.now() + 10_000,
      admission: {
        admit,
        allows: () => true,
        refused: 0,
        recordRefusals: () => {},
      },
    };
  }

  async function literalSearch(
    userId: string,
    scope: string,
    patterns: ReadonlyArray<string>,
    admit?: (locator: string) => boolean,
  ): Promise<SearchProducerResult> {
    return CHAT_SEARCH_ADAPTER.produce(
      'literal',
      literalCall(userId, scope, patterns, admit),
    );
  }

  async function querySearch(
    userId: string,
    scope: string,
    query: string,
    queryEmbedder?: ToolContext['queryEmbedder'],
  ): Promise<SearchProducerResult> {
    const call = literalCall(userId, scope, []);

    return CHAT_SEARCH_ADAPTER.produce('query', {
      ...call,
      context: {
        ...call.context,
        ...(queryEmbedder !== undefined && { queryEmbedder }),
      },
      args: { patterns: [], literal: false, ignoreCase: false, query },
    });
  }

  beforeAll(async () => {
    const postgres = await import('postgres');
    const connect = postgres.default ?? postgres;
    const ssl = /sslmode=require/.test(TEST_DB_URL!) ? 'require' : false;
    sqlClient = connect(TEST_DB_URL!, { ssl, max: 3 });
    db = drizzle({ client: sqlClient });
    tenantDb = new TenantDbService(db);
    indexService = new SearchIndexService(tenantDb);
    a = crypto.randomUUID();
    b = crypto.randomUUID();

    for (const id of [a, b]) {
      await sqlClient`INSERT INTO users (id, name, email) VALUES (${id}, 'S', ${`s-${id}@t.com`})`;
    }

    // A: title + mixed-role content (system/tool must be excluded).
    await seedChat(a, 'TypeScript project', [
      { role: 'user', text: 'how do I use zorptangle generics' },
      { role: 'assistant', text: 'zorptangle generics work like this' },
      { role: 'system', text: 'SECRETSYSPROMPT do not reveal' },
      { role: 'tool', text: 'TOOLINTERNALTOKEN abc123' },
    ]);
    // A: title-only (no matching content).
    titleOnlyChat = await seedChat(a, 'Groceries', [
      { role: 'user', text: 'buy milk' },
    ]);
    // A: untitled, content-only.
    await seedChat(a, null, [
      { role: 'user', text: 'untitled zorptangle question' },
    ]);

    canonicalMultilineChat = await seedChat(a, 'Canonical multiline query', [
      { role: 'user', text: 'ordinary opening line\nrare secondlinephrase' },
    ]);

    multiChunkChat = await seedChat(a, 'Multi-chunk literal hits', [
      { role: 'user', text: `chunkorderneedle first ${'a'.repeat(3500)}` },
      {
        role: 'assistant',
        text: `chunkorderneedle second ${'b'.repeat(3500)}`,
      },
    ]);
    literalOldChat = await seedChat(a, 'Old Endesa tariff', [
      { role: 'user', text: 'Endesa tariff 2.0TD' },
    ]);
    await tenantDb.runAs(a, (tx) =>
      tx.execute(
        sql`UPDATE messages SET created_at = '2025-03-15T12:00:00Z' WHERE chat_id = ${literalOldChat}`,
      ),
    );

    dateRangeChat = await seedChat(a, 'September tariff', [
      { role: 'user', text: 'septemberneedle tariff' },
    ]);
    await tenantDb.runAs(a, (tx) =>
      tx.execute(
        sql`UPDATE messages SET created_at = '2026-09-15T12:00:00Z' WHERE chat_id = ${dateRangeChat}`,
      ),
    );

    rangeWithOldFirstChat = await seedChat(a, 'Range-filtered messages', [
      { role: 'user', text: 'septemberneedle absent from this old message' },
      { role: 'assistant', text: 'septemberonly in the second message' },
    ]);
    await tenantDb.runAs(a, (tx) =>
      tx.execute(sql`
        UPDATE messages
        SET created_at = CASE
          WHEN seq = 1 THEN '2026-01-15T12:00:00Z'::timestamptz
          ELSE '2026-09-15T12:00:00Z'::timestamptz
        END
        WHERE chat_id = ${rangeWithOldFirstChat}
      `),
    );

    for (let index = 0; index < 50; index++) {
      const falsePositiveChat = await seedChat(a, `Paging candidate ${index}`, [
        { role: 'user', text: 'CasePageHit is only a casing candidate' },
      ]);

      await tenantDb.runAs(a, (tx) =>
        tx.execute(sql`
          UPDATE chats
          SET updated_at = ${new Date(Date.UTC(2027, 0, index + 1))}
          WHERE id = ${falsePositiveChat}
        `),
      );
    }

    casePageMatchChat = await seedChat(a, 'Actual lower-case match', [
      { role: 'user', text: 'casepagehit is a verified match' },
    ]);
    await tenantDb.runAs(a, (tx) =>
      tx.execute(sql`
        UPDATE chats
        SET updated_at = '2025-01-01T00:00:00Z'::timestamptz
        WHERE id = ${casePageMatchChat}
      `),
    );
    // A: Cyrillic title + content (case-insensitive non-ASCII).
    await seedChat(a, 'Проект Альфа', [
      { role: 'user', text: 'привет мир как дела' },
    ]);

    foreignLiteralChat = await seedChat(b, 'TypeScript secrets', [
      { role: 'user', text: 'zorptangle generics' },
    ]);

    // B: a PUBLIC chat with distinctive content — must never surface for A.
    const pub = await seedChat(b, 'Public thing', [
      { role: 'user', text: 'zzpublicsecretterm unique marker' },
    ]);

    await tenantDb.runAs(b, (tx) =>
      tx.execute(sql`UPDATE chats SET visibility = 'public' WHERE id = ${pub}`),
    );

    controlProjectionChat = await seedChat(a, 'Control projection', [
      {
        role: 'system',
        text: 'zzsystempromptamber',
      },
      {
        role: 'user',
        parts: [
          {
            type: 'data-context',
            data: {
              v: 1,
              producer: 'effective-context-change',
              form: 'notice',
              runId: '11111111-1111-4111-8111-111111111111',
              payload: {
                cause: 'model',
                fromModelId: 'zzprevmodelquartz',
                toModelId: 'zzcurrentmodelvelvet',
              },
              text: '<system-reminder>zzreminderprosecobalt</system-reminder>',
            },
          },
          {
            type: 'data-context',
            data: {
              v: 1,
              producer: 'tool-availability',
              form: 'notice',
              runId: '22222222-2222-4222-8222-222222222222',
              payload: {
                kind: 'delta',
                added: [],
                removed: ['zzremovedtoolscarlet'],
                unavailable: [
                  {
                    id: 'zzunavailabletoolazure',
                    reason: 'source_disconnected',
                  },
                ],
                becameUnavailable: [],
                nowAvailable: [],
              },
              text: '<system-reminder>zzavailabilityreminderbronze</system-reminder>',
            },
          },
          {
            type: 'data-context',
            data: {
              v: 1,
              producer: 'prompt-imports',
              form: 'notice',
              runId: '33333333-3333-4333-8333-333333333333',
              payload: {
                imports: [
                  {
                    locator: 'zzprivatelocatorplum.md',
                    resolved:
                      '/srv/zzprivateresolvedteal/zzprivatelocatorplum.md',
                    outcome: 'imported',
                    truncated: true,
                  },
                ],
                omitted: ['zzprivateomittedcoral.md'],
              },
              text: '<system-reminder producer="prompt-imports" form="notice">zzimportedbodyrust</system-reminder>',
            },
          },
          {
            type: 'tool-search_conversations',
            inputSchema: 'zztoolschemamercury',
          },
          { type: 'text', text: 'zzhumanoriginalgreen' },
        ],
      },
    ]);
    await tenantDb.runAs(a, (tx) =>
      new MessagesRepository(tx).createCheckpoint({
        chatId: controlProjectionChat,
        absorbedThroughSeq: 1,
        part: createCompactionCheckpointPart(
          'zzcheckpointindigo zzcompactionlilac',
        ),
        usage: { modelId: 'checkpoint-model' },
      }),
    );

    // Populate the projection for every seeded chat (post-commit reindex).
    for (const { id, owner } of owned) {
      await indexService.reindexChat(id, owner);
    }
  });

  afterAll(async () => {
    if (sqlClient) {
      await sqlClient`DELETE FROM users WHERE id IN (${a}, ${b})`;
      await sqlClient.end();
    }
  });

  it('finds old indexed Chat literals and emits a message locator', async () => {
    const result = await literalSearch(a, 'chat://', ['2.0TD']);

    expect(result.outcome).toBe('indexed');
    expect(result.passages).toContainEqual(
      expect.objectContaining({
        locator: `chat://${literalOldChat}/1:L1-1`,
        content: 'Endesa tariff 2.0TD',
      }),
    );
  });

  it('pages past case-insensitive index false positives to find verified Chats', async () => {
    const result = await literalSearch(a, 'chat://', ['casepagehit']);

    expect(result.passages.map((passage) => passage.item?.locator)).toContain(
      `chat://${casePageMatchChat}`,
    );
    expect(
      result.passages.some((passage) =>
        passage.content.includes('CasePageHit'),
      ),
    ).toBe(false);
  });

  it('hydrates every matching projection chunk in message order', async () => {
    const result = await literalSearch(a, 'chat://', ['chunkorderneedle']);

    expect(
      result.passages
        .filter(
          (passage) => passage.item?.locator === `chat://${multiChunkChat}`,
        )
        .map((passage) => passage.locator),
    ).toEqual([
      `chat://${multiChunkChat}/1:L1-1`,
      `chat://${multiChunkChat}/2:L1-1`,
    ]);
  });

  it('preselects by title and leaves title-only Chat items without excerpts', async () => {
    const result = await literalSearch(a, 'chat://', ['Groceries']);
    const locator = `chat://${titleOnlyChat}`;
    const passage = result.passages.find((item) => item.locator === locator);

    expect(passage?.content).toBe('');
    expect(passage?.item).toEqual({
      locator,
      kind: 'chat',
      title: 'Groceries',
    });
  });

  it('returns indexed empty results, enforces one-Chat scopes, and hides refused Chats', async () => {
    const empty = await literalSearch(a, 'chat://', ['not-present']);

    const single = await literalSearch(a, `chat://${literalOldChat}`, [
      'tariff',
    ]);

    const refused = await literalSearch(
      a,
      `chat://${literalOldChat}`,
      ['Endesa'],
      () => false,
    );

    expect(empty).toMatchObject({ outcome: 'indexed', passages: [] });
    expect(
      single.passages.every(
        (passage) => passage.item?.locator === `chat://${literalOldChat}`,
      ),
    ).toBe(true);
    expect(refused).toEqual({
      outcome: 'unavailable',
      reason: 'not_found',
      passages: [],
    });
  });

  it('filters candidates by owner and refuses empty identities', async () => {
    const ownSearch = await literalSearch(a, 'chat://', ['zorptangle']);
    const emptyIdentity = await literalSearch('', 'chat://', ['zorptangle']);

    expect(
      ownSearch.passages.some(
        (passage) => passage.item?.locator === `chat://${foreignLiteralChat}`,
      ),
    ).toBe(false);
    expect(emptyIdentity).toEqual({
      outcome: 'unavailable',
      reason: 'not_found',
      passages: [],
    });
  });

  it('applies date windows to literal and query searches', async () => {
    const literal = await literalSearch(a, 'chat://:D2026-09', [
      'septemberneedle',
    ]);

    const lowerCaseLiteral = await literalSearch(a, 'chat://:d2026-09', [
      'septemberneedle',
    ]);

    const titleOnly = await literalSearch(a, 'chat://:D2026-09', ['Groceries']);
    const query = await querySearch(a, 'chat://:D2026-09', 'septemberneedle');

    const singleChatQuery = await querySearch(
      a,
      `chat://${dateRangeChat}:D2026-09`,
      'septemberneedle',
    );

    const scopedMessage = await literalSearch(a, 'chat://:D2026-09', [
      'septemberonly',
    ]);

    expect(literal.passages.map((passage) => passage.item?.locator)).toEqual([
      `chat://${dateRangeChat}`,
    ]);
    expect(
      lowerCaseLiteral.passages.map((passage) => passage.item?.locator),
    ).toEqual([`chat://${dateRangeChat}`]);
    expect(titleOnly.passages).toEqual([]);
    expect(query.outcome).toBe('full');
    expect(query.passages.map((passage) => passage.item?.locator)).toEqual([
      `chat://${dateRangeChat}`,
    ]);
    expect(
      singleChatQuery.passages.map((passage) => passage.item?.locator),
    ).toEqual([`chat://${dateRangeChat}`]);
    expect(scopedMessage.passages.map((passage) => passage.locator)).toEqual([
      `chat://${rangeWithOldFirstChat}/2:L1-1`,
    ]);
  });

  it('selects a canonical query match beyond the first message line', async () => {
    const result = await querySearch(
      a,
      `chat://${canonicalMultilineChat}`,
      'secondlinephrase',
    );

    expect(result.passages).toContainEqual(
      expect.objectContaining({
        locator: `chat://${canonicalMultilineChat}/1:L1-2`,
        content: 'ordinary opening line\nrare secondlinephrase',
      }),
    );
  });

  it('reports embedding fallback as degraded and the no-model path as full', async () => {
    const full = await querySearch(a, 'chat://', 'zorptangle');

    const degraded = await querySearch(a, 'chat://', 'zorptangle', {
      embedQueryForSearch: () =>
        Promise.resolve({ fallback: 'provider_error' }),
    });

    expect(full.outcome).toBe('full');
    expect(degraded).toMatchObject({
      outcome: 'degraded',
      reason: 'provider_error',
    });
  });

  it('reports a query that its statement timeout cancels as timed out', async () => {
    // The lock holds the search until its own 3 s limit cancels it.
    const error: unknown = await sqlClient.begin(async (lock) => {
      await lock`LOCK TABLE search_chat_documents IN ACCESS EXCLUSIVE MODE`;

      return querySearch(a, 'chat://', 'zorptangle').catch(
        (error: unknown) => error,
      );
    });

    expect(producerErrorReason(error)).toBe('timed_out');
  }, 15_000);

  it('matches by title (snippet null for a title-only match)', async () => {
    const results = await search(a, 'Groceries');
    const g = results.find((r) => r.title === 'Groceries');
    expect(g).toBeDefined();
    expect(g?.snippet).toBeNull();
    expect(g).toHaveProperty('bestDocumentId', null);
  });

  it('returns updatedAt as a Date, so the API serializes it as ISO 8601', async () => {
    // `db.execute` hands timestamps back as Postgres text; the route's
    // `date-time` schema needs `2026-…T…Z`, not `2026-… …+00`.
    const [hit] = await search(a, 'Groceries');
    expect(hit?.updatedAt).toBeInstanceOf(Date);
  });

  it('matches by user/assistant content with a highlighted snippet', async () => {
    const results = await search(a, 'zorptangle');
    const c = results.find((r) => r.title === 'TypeScript project');
    expect(c).toBeDefined();
    expect(c?.snippet).toContain('zorptangle');

    if (!c) {
      throw new Error('expected a content search result');
    }

    const [document] = await tenantDb.runAs(a, (tx) =>
      tx
        .select({ id: schema.searchChatDocuments.id })
        .from(schema.searchChatDocuments)
        .where(
          and(
            eq(schema.searchChatDocuments.chatId, c.id),
            eq(schema.searchChatDocuments.ownerUserId, a),
          ),
        )
        .orderBy(schema.searchChatDocuments.id)
        .limit(1),
    );

    expect(c).toHaveProperty('bestDocumentId', document?.id);
  });

  it('is case-insensitive by title, lowercased (fixes #171)', async () => {
    const results = await search(a, 'typescript project');
    expect(results.some((r) => r.title === 'TypeScript project')).toBe(true);
  });

  it('is case-insensitive for non-ASCII (Cyrillic) title and content', async () => {
    const byTitle = await search(a, 'проект альфа');
    expect(byTitle.some((r) => r.title === 'Проект Альфа')).toBe(true);
    const byContent = await search(a, 'ПРИВЕТ');
    expect(byContent.some((r) => r.title === 'Проект Альфа')).toBe(true);
  });

  it('matches a typo/partial word via the trigram leg', async () => {
    const results = await search(a, 'zorptangl'); // missing trailing 'e'
    expect(results.some((r) => r.title === 'TypeScript project')).toBe(true);
  });

  it('matches a mid-word substring (restored ILIKE recall)', async () => {
    // Interior fragment of "zorptangle" — not a whole lexeme, so FTS misses it;
    // the trigram leg's ILIKE arm catches it.
    const results = await search(a, 'rptangl');
    expect(results.some((r) => r.title === 'TypeScript project')).toBe(true);
  });

  it('case-normalizes a capitalized content query on the trigram leg', async () => {
    // Uppercase + typo content query: only the case-normalized trigram leg can
    // match (the corpus is lowercased and word_similarity is case-sensitive).
    const results = await search(a, 'ZORPTANGL');
    expect(results.some((r) => r.title === 'TypeScript project')).toBe(true);
  });

  it('an untitled chat can match by content — title is null', async () => {
    const results = await search(a, 'untitled zorptangle question');
    const untitled = results.find((r) => r.title === null);
    expect(untitled).toBeDefined();
    expect(untitled?.snippet).toContain('zorptangle');
  });

  it('EXCLUDES system-role content from matches (no prompt leak)', async () => {
    expect(await search(a, 'SECRETSYSPROMPT')).toEqual([]);
  });

  it('EXCLUDES tool-role content from matches (no tool leak)', async () => {
    expect(await search(a, 'TOOLINTERNALTOKEN')).toEqual([]);
  });

  it('excludes model-context controls, receipts, checkpoints, prompts, tool schemas, and generated summaries while retaining original text', async () => {
    for (const query of [
      'zzprevmodelquartz',
      'zzcurrentmodelvelvet',
      'zzreminderprosecobalt',
      'zzremovedtoolscarlet',
      'zzunavailabletoolazure',
      'zzavailabilityreminderbronze',
      'zzprivatelocatorplum',
      'zzprivateresolvedteal',
      'zzprivateomittedcoral',
      'zzimportedbodyrust',
      'zzsystempromptamber',
      'zztoolschemamercury',
      'zzcompactionlilac',
      'zzcheckpointindigo',
    ]) {
      expect(
        (await search(a, query)).some((r) => r.id === controlProjectionChat),
      ).toBe(false);
      expect(await search(b, query)).toEqual([]);
    }

    const visible = (await search(a, 'zzhumanoriginalgreen')).find(
      (result) => result.id === controlProjectionChat,
    );

    expect(visible?.snippet).toContain('zzhumanoriginalgreen');
    expect(JSON.stringify(visible)).not.toMatch(
      /zz(prevmodel|currentmodel|reminderprose|removedtool|unavailabletool|availabilityreminder|systemprompt|toolschema|compaction|checkpoint|privatelocator|privateresolved|privateomitted|importedbody)/,
    );
  });

  it('does not match synthetic role labels through FTS or trigram', async () => {
    const id = await seedChat(a, 'Role-only', [
      { role: 'user', text: 'quartz nebula' },
      { role: 'assistant', text: 'velvet comet' },
    ]);

    await indexService.reindexChat(id, a);

    for (const query of [
      'user',
      'use',
      'usar',
      'assistant',
      'assis',
      'assistnt',
    ]) {
      expect((await search(a, query)).some((r) => r.id === id)).toBe(false);
    }
  });

  it('still matches a literal role word in message content with role attribution', async () => {
    const id = await seedChat(a, 'Literal role word', [
      { role: 'user', text: 'The assistant should remember this.' },
    ]);

    await indexService.reindexChat(id, a);
    const result = (await search(a, 'assistant')).find((r) => r.id === id);
    expect(result?.snippet).toContain('user]');
    expect(result?.snippet).toContain('assistant');
  });

  it('still matches a literal role word in a title', async () => {
    const id = await seedChat(a, 'User research', [
      { role: 'user', text: 'unrelated content' },
    ]);

    await indexService.reindexChat(id, a);
    expect((await search(a, 'user')).some((r) => r.id === id)).toBe(true);
  });

  // media-attachments "An attachment filename is not searchable": the text
  // beside the file part is indexed, the part's name and locator are not.
  it('indexes nothing from an owner file part', async () => {
    const mediaId = '0192f3a4-5b6c-7d8e-9f01-00000000000a';

    const id = await seedChat(a, null, [
      {
        role: 'user',
        parts: [
          { type: 'text', text: 'zzattachmenttext' },
          {
            type: 'file',
            mediaType: 'image/png',
            url: `media://${mediaId}`,
            filename: 'zzquarterly.png',
          },
        ],
      },
      {
        role: 'user',
        parts: [
          {
            type: 'file',
            mediaType: 'image/png',
            url: `media://${mediaId}`,
            filename: 'zzquarterly.png',
          },
        ],
      },
    ]);

    await indexService.reindexChat(id, a);

    expect((await search(a, 'zzattachmenttext')).some((r) => r.id === id)).toBe(
      true,
    );

    for (const query of ['zzquarterly', mediaId]) {
      expect((await search(a, query)).some((r) => r.id === id)).toBe(false);
    }
  });

  it('returns [] for a blank or whitespace query', async () => {
    expect(await search(a, '')).toEqual([]);
    expect(await search(a, '   ')).toEqual([]);
  });

  it('escapes wildcard chars (a bare % is literal, not match-all)', async () => {
    expect(await search(a, '%')).toEqual([]);
  });

  it('produces a deterministic (stable) result order', async () => {
    const first = await search(a, 'zorptangle');
    const second = await search(a, 'zorptangle');
    expect(first.map((r) => r.id)).toEqual(second.map((r) => r.id));
  });

  it('never returns another tenant’s chats, even on a matching query', async () => {
    const results = await search(a, 'zorptangle');
    expect(results.every((r) => r.title !== 'TypeScript secrets')).toBe(true);
    const bResults = await search(b, 'zorptangle');
    // Exact set: B's only chat containing "zorptangle" is 'TypeScript secrets'.
    // An exact-set assertion (not "contains own AND excludes one named A title")
    // catches ANY cross-tenant leak or duplicate — e.g. A's untitled zorptangle
    // chat surfacing for B would slip past a title-specific `every(...)` check.
    expect(bResults.map((r) => r.title)).toEqual(['TypeScript secrets']);
  });

  it('never returns another tenant’s PUBLIC chat via search', async () => {
    const results = await search(a, 'zzpublicsecretterm');
    expect(results).toEqual([]);
  });

  it('both projection tables are FORCE ROW LEVEL SECURITY', async () => {
    const rows = await sqlClient`
      SELECT relname, relforcerowsecurity FROM pg_class
      WHERE relname IN ('search_chat_documents','search_chat_state') ORDER BY relname`;

    // ORDER BY relname is alphabetical: search_chat_documents < search_chat_state.
    expect(rows.map((r) => [r.relname, r.relforcerowsecurity])).toEqual([
      ['search_chat_documents', true],
      ['search_chat_state', true],
    ]);
  });
});

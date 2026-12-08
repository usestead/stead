import {
  compileGrepPatterns,
  type CompiledGrepPatterns,
  type GrepPassage,
} from '@workspace/native-file-tools';
import { sql, type SQL } from 'drizzle-orm';
import { candidatePassages } from './chat-search-adapter-literal-passages';

export { queryChats } from './chat-search-adapter-query';

import type { Db } from '../../db/tenant-db.service';
import type { SearchAdapterCall, SearchProducerResult } from '../../sdk';
import { hydrateCanonicalSearchCandidate } from '../../search/chat';
import {
  eligibleMessagePredicate,
  timestamptzParam,
} from '../message-eligibility';
import { normalizeForSearch } from '../../retrieval/text';
import type { TimeRange } from '../messages/chats-search-scope';

export const MAX_CHATS = 50;

export type ChatSearchScope = {
  readonly chatId?: string;
  readonly selector?: string;
  readonly timeRange?: TimeRange;
};

type CandidateRow = {
  chat_id: string;
  title: string | null;
  best_document_id: string | null;
};

type LiteralCandidate = {
  readonly chat_id: string;
  readonly title: string | null;
  readonly best_document_id: string | null;
};

type LiteralQueryPredicates = {
  readonly content: SQL;
  readonly title: SQL;
};

type LiteralCandidateFilters = {
  readonly after: SQL;
  readonly before: SQL;
  readonly chat: SQL;
};

type ChatCorpusItem = {
  readonly locator: string;
  readonly kind: 'chat';
  readonly title?: string;
};

type PassageBatch = {
  passages: Array<GrepPassage>;
  bytesRead: number;
  reason?: 'byte_bound' | 'deadline';
};

type LiteralDocumentHydrationRequest = {
  tx: Db;
  scope: ChatSearchScope;
  call: SearchAdapterCall;
  candidate: LiteralCandidate;
  documentId: string;
  patterns: CompiledGrepPatterns;
  item: ChatCorpusItem;
  maxBytes: number;
  seenMessages: Set<number>;
};

type LiteralCandidateCollectionRequest = {
  tx: Db;
  scope: ChatSearchScope;
  call: SearchAdapterCall;
  candidate: LiteralCandidate;
  patterns: CompiledGrepPatterns;
  maxBytes: number;
  item: ChatCorpusItem;
  documentIds: ReadonlyArray<{ id: string }>;
};

export async function literalChats(
  scope: ChatSearchScope,
  call: SearchAdapterCall,
): Promise<SearchProducerResult> {
  const compiled = compileGrepPatterns({
    patterns: call.args.patterns,
    literal: true,
    ignoreCase: call.args.ignoreCase,
  });

  if (!compiled.ok)
    return { outcome: 'unavailable', reason: 'invalid_pattern', passages: [] };

  const result = await collectLiteralResults(scope, call, compiled.compiled);

  return {
    outcome: 'indexed',
    ...(result.reason !== undefined && { reason: result.reason }),
    passages: result.passages,
    bytesRead: result.bytesRead,
  };
}

type LiteralPassageResult = {
  passages: Array<GrepPassage>;
  bytesRead: number;
  reason?: 'byte_bound' | 'deadline';
};

async function collectLiteralResults(
  scope: ChatSearchScope,
  call: SearchAdapterCall,
  patterns: CompiledGrepPatterns,
): Promise<LiteralPassageResult> {
  const state: LiteralPassageResult & {
    seenPassages: Set<string>;
    verified: Set<string>;
  } = {
    passages: [],
    bytesRead: 0,
    seenPassages: new Set(),
    verified: new Set(),
  };

  for (let offset = 0; ; offset += MAX_CHATS) {
    if (Date.now() >= call.deadlineAt) {
      state.reason = 'deadline';
      break;
    }

    if (call.budget.bytes !== null && state.bytesRead >= call.budget.bytes) {
      state.reason = 'byte_bound';
      break;
    }

    const page = await hydrateLiteralPage({
      scope,
      call,
      patterns,
      offset,
      maxBytes:
        call.budget.bytes === null
          ? Number.POSITIVE_INFINITY
          : call.budget.bytes - state.bytesRead,
    });

    if (page === null) break;

    collectPagePassages(state, page);

    if (state.verified.size >= MAX_CHATS || state.reason !== undefined) break;
  }

  return state;
}

function collectPagePassages(
  state: LiteralPassageResult & {
    seenPassages: Set<string>;
    verified: Set<string>;
  },
  page: LiteralPassageResult,
): void {
  state.bytesRead += page.bytesRead;
  state.reason = page.reason;

  for (const passage of page.passages) {
    const chatLocator = passage.item?.locator ?? passage.locator;
    const isKnownChat = state.verified.has(chatLocator);

    if (!isKnownChat && state.verified.size >= MAX_CHATS) continue;

    state.verified.add(chatLocator);

    if (state.seenPassages.has(passage.locator)) continue;
    state.seenPassages.add(passage.locator);
    state.passages.push(passage);
  }
}

type LiteralPageRequest = {
  readonly scope: ChatSearchScope;
  readonly call: SearchAdapterCall;
  readonly patterns: CompiledGrepPatterns;
  readonly offset: number;
  readonly maxBytes: number;
};

async function hydrateLiteralPage({
  scope,
  call,
  patterns,
  offset,
  maxBytes,
}: LiteralPageRequest): Promise<LiteralPassageResult | null> {
  const candidates = await findLiteralCandidates(scope, call, offset);

  if (candidates.length === 0) return null;

  return hydrateLiteralCandidates({
    scope,
    call,
    candidates,
    patterns,
    maxBytes,
  });
}

async function findLiteralCandidates(
  scope: ChatSearchScope,
  call: SearchAdapterCall,
  offset: number,
): Promise<Array<LiteralCandidate>> {
  const predicates = literalQueryPredicates(call.args.patterns);
  const filters = literalCandidateFilters(scope);

  return call.context.ownerDb.run(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = 3000`);

    const rows = await tx.execute<CandidateRow>(sql`
      SELECT candidate.chat_id, candidate.title, candidate.best_document_id
      FROM (
        SELECT DISTINCT ON (c.id)
          c.id AS chat_id,
          c.title,
          d.id AS best_document_id,
          c.updated_at AS activity
        FROM chats AS c
        LEFT JOIN search_chat_documents AS d
          ON d.chat_id = c.id AND d.owner_user_id = c.owner_user_id
        WHERE c.owner_user_id = ${call.context.userId}
          AND current_setting('app.current_user_id', true) = ${call.context.userId}
          ${filters.chat}
          AND (${predicates.content} OR ${predicates.title})
          AND EXISTS (
            SELECT 1 FROM messages AS m
            WHERE m.chat_id = c.id
              AND ${eligibleMessagePredicate('m')}
              ${filters.after} ${filters.before}
          )
        ORDER BY c.id, d.id
      ) AS candidate
      ORDER BY candidate.activity DESC, candidate.chat_id
      LIMIT ${MAX_CHATS} OFFSET ${offset}
    `);

    return [...rows];
  });
}

function literalCandidateFilters(
  scope: ChatSearchScope,
): LiteralCandidateFilters {
  const range = scope.timeRange;

  return {
    after: range?.after
      ? sql`AND m.created_at >= ${timestamptzParam(range.after)}`
      : sql``,
    before: range?.before
      ? sql`AND m.created_at < ${timestamptzParam(range.before)}`
      : sql``,
    chat: scope.chatId ? sql`AND c.id = ${scope.chatId}` : sql``,
  };
}

function literalQueryPredicates(
  patterns: ReadonlyArray<string>,
): LiteralQueryPredicates {
  const contentPatterns = patterns.flatMap((pattern) => {
    const normalized = normalizeForSearch(pattern);

    return normalized.length === 0
      ? []
      : [`%${normalized.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`];
  });

  if (contentPatterns.length !== patterns.length) {
    return { content: sql`true`, title: sql`true` };
  }

  const titlePatterns = patterns.flatMap((pattern) =>
    pattern.length === 0
      ? []
      : [`%${pattern.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`],
  );

  const content = likePredicates(contentPatterns, literalContentPredicate);

  const title = likePredicates(
    titlePatterns,
    (pattern) => sql`c.title ILIKE ${pattern} ESCAPE E'\\\\'`,
  );

  return { content, title };
}

function literalContentPredicate(pattern: string): SQL {
  return sql`
    (
      d.normalized_content ILIKE ${pattern} ESCAPE E'\\\\'
      OR EXISTS (
        SELECT 1
        FROM search_chat_documents AS d_next
        WHERE d_next.chat_id = d.chat_id
          AND d_next.owner_user_id = d.owner_user_id
          AND d_next.first_message_id = d.first_message_id
          AND d_next.last_message_id = d.last_message_id
          AND d_next.first_message_text_offset = d.last_message_text_offset_exclusive
          AND (d.normalized_content || d_next.normalized_content)
            ILIKE ${pattern} ESCAPE E'\\\\'
      )
    )
  `;
}

function likePredicates(
  patterns: ReadonlyArray<string>,
  predicate: (pattern: string) => SQL,
): SQL {
  const clauses = patterns.map(predicate);

  return clauses.length > 0
    ? sql`(${sql.join(clauses, sql` OR `)})`
    : sql`false`;
}

type LiteralHydrationRequest = {
  readonly scope: ChatSearchScope;
  readonly call: SearchAdapterCall;
  readonly candidates: ReadonlyArray<LiteralCandidate>;
  readonly patterns: CompiledGrepPatterns;
  readonly maxBytes: number;
};

async function hydrateLiteralCandidates({
  scope,
  call,
  candidates,
  patterns,
  maxBytes,
}: LiteralHydrationRequest): Promise<LiteralPassageResult> {
  return call.context.ownerDb.run(async (tx) => {
    const passages: Array<GrepPassage> = [];
    let bytesRead = 0;
    let reason: 'byte_bound' | 'deadline' | undefined;

    for (const candidate of candidates) {
      if (Date.now() >= call.deadlineAt) {
        reason = 'deadline';
        break;
      }

      const hydrated = await hydrateLiteralCandidate({
        tx,
        scope,
        call,
        candidate,
        patterns,
        maxBytes: maxBytes - bytesRead,
      });

      if (!hydrated) continue;

      bytesRead += hydrated.bytesRead;
      passages.push(...hydrated.passages);

      if (hydrated.reason !== undefined) {
        reason = hydrated.reason;
        break;
      }
    }

    return { passages, bytesRead, ...(reason !== undefined && { reason }) };
  });
}

async function hydrateLiteralCandidate({
  tx,
  scope,
  call,
  candidate,
  patterns,
  maxBytes,
}: {
  tx: Db;
  scope: ChatSearchScope;
  call: SearchAdapterCall;
  candidate: LiteralCandidate;
  patterns: CompiledGrepPatterns;
  maxBytes: number;
}): Promise<PassageBatch | null> {
  const chatLocator = `chat://${candidate.chat_id}`;

  if (!call.admission.admit(chatLocator)) return null;

  const item = chatCorpusItem(chatLocator, candidate);
  const documentIds = await hydrateCandidateDocumentIds(tx, call, candidate);

  const state = await collectCandidatePassages({
    tx,
    scope,
    call,
    candidate,
    patterns,
    maxBytes,
    item,
    documentIds,
  });

  addTitlePassage({
    passages: state.passages,
    candidate,
    chatLocator,
    item,
    patterns,
  });

  return state;
}

async function collectCandidatePassages({
  tx,
  scope,
  call,
  candidate,
  patterns,
  maxBytes,
  item,
  documentIds,
}: LiteralCandidateCollectionRequest): Promise<PassageBatch> {
  const seenDocuments = new Set<string>();
  const seenMessages = new Set<number>();
  const state: PassageBatch = { passages: [], bytesRead: 0 };

  for (const documentId of documentIds) {
    if (Date.now() >= call.deadlineAt) {
      state.reason = 'deadline';
      break;
    }

    if (!rememberDocument(seenDocuments, documentId.id)) continue;

    const result = await hydrateOneCandidateDocument({
      tx,
      scope,
      call,
      candidate,
      documentId: documentId.id,
      patterns,
      item,
      maxBytes: maxBytes - state.bytesRead,
      seenMessages,
    });

    if (!result) continue;

    state.bytesRead += result.bytesRead;
    state.passages.push(...result.passages);

    if (result.reason !== undefined) {
      state.reason = result.reason;
      break;
    }
  }

  return state;
}

function rememberDocument(seen: Set<string>, id: string): boolean {
  const isNew = !seen.has(id);
  seen.add(id);

  return isNew;
}

async function hydrateOneCandidateDocument({
  tx,
  scope,
  call,
  candidate,
  documentId,
  patterns,
  item,
  maxBytes,
  seenMessages,
}: LiteralDocumentHydrationRequest): Promise<PassageBatch | null> {
  const document = await hydrateCanonicalSearchCandidate(
    tx,
    call.context.userId,
    { chatId: candidate.chat_id, bestDocumentId: documentId },
  );

  if (!document) return null;

  const unseenMessages = document.messages.filter((message) => {
    if (seenMessages.has(message.messageSeq)) return false;
    seenMessages.add(message.messageSeq);

    return true;
  });

  return candidatePassages({
    messages: unseenMessages,
    range: scope.timeRange,
    patterns,
    item,
    maxBytes,
    deadlineAt: call.deadlineAt,
  });
}

async function hydrateCandidateDocumentIds(
  tx: Db,
  call: SearchAdapterCall,
  candidate: LiteralCandidate,
): Promise<Array<{ id: string }>> {
  const content = literalQueryPredicates(call.args.patterns).content;

  const rows = await tx.execute<{ id: string }>(sql`
    SELECT DISTINCT ON (message.seq) d.id
    FROM search_chat_documents AS d
    INNER JOIN messages AS message
      ON message.chat_id = d.chat_id
     AND message.seq BETWEEN d.first_seq AND d.last_seq
    WHERE d.chat_id = ${candidate.chat_id}
      AND d.owner_user_id = ${call.context.userId}
      AND current_setting('app.current_user_id', true) = ${call.context.userId}
      AND ${content}
    ORDER BY message.seq ASC, d.id ASC
  `);

  return [...rows];
}

function addTitlePassage({
  passages,
  candidate,
  chatLocator,
  item,
  patterns,
}: {
  passages: Array<GrepPassage>;
  candidate: LiteralCandidate;
  chatLocator: string;
  item: ChatCorpusItem;
  patterns: CompiledGrepPatterns;
}): void {
  if (passages.length === 0 && titleMatches(candidate.title, patterns))
    passages.push({ locator: chatLocator, content: '', matches: [], item });
}

function chatCorpusItem(
  locator: string,
  candidate: LiteralCandidate,
): ChatCorpusItem {
  return {
    locator,
    kind: 'chat',
    ...(candidate.title !== null && { title: candidate.title }),
  };
}

function titleMatches(
  title: string | null,
  patterns: CompiledGrepPatterns,
): boolean {
  return title !== null && Boolean(patterns.matches(title));
}

import {
  compileGrepPatterns,
  type CompiledGrepPatterns,
  type GrepPassage,
} from '@workspace/native-file-tools';
import { sql, type SQL } from 'drizzle-orm';

import type {
  SearchAdapterCall,
  SearchProducerResult,
} from '../sdk';
import type { QueryEmbedResult } from '../search/chat-search-query-embedder';
import type { HybridSearchResult } from '../retrieval/fusion';
import {
  hydrateCanonicalSearchCandidate,
  type CanonicalSearchMessage,
} from '../search/chat/canonical-search-hydrator';
import { normalizeForSearch } from '../retrieval/text';
import { eligibleMessagePredicate } from './message-eligibility';
import type { TimeRange } from './chats-search-scope';
import { buildChatSearchQuery, toHybridSearchResult } from './messages/chats-search-query';

export const MAX_CHATS = 50;
const MAX_PASSAGES_PER_CHAT = 20;
const MAX_EXCERPT_CODE_POINTS = 500;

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
type ChatCorpusItem = {
  readonly locator: string;
  readonly kind: 'chat';
  readonly title?: string;
};

type PassageBatch = {
  passages: Array<GrepPassage>;
  bytesRead: number;
};
type MessagePassageBatch = {
  passages: Array<GrepPassage>;
  truncated: boolean;
};

export async function queryChats(
  scope: ChatSearchScope,
  call: SearchAdapterCall,
): Promise<SearchProducerResult> {
  const query = call.args.query ?? '';
  const embedding = call.context.queryEmbedder
    ? await call.context.queryEmbedder.embedQueryForSearch(
        'tool',
        query,
        call.context.abortSignal,
      )
    : { fallback: 'no_model' as const };
  const fallback = 'fallback' in embedding ? embedding.fallback : 'no_model';
  const candidates = await findQueryCandidates(scope, call, query, embedding);
  const passages = await queryPassages(candidates, call);

  return {
    outcome: fallback === 'no_model' ? 'full' : 'degraded',
    ...(fallback !== 'no_model' && { reason: fallback }),
    passages,
  };
}

async function findQueryCandidates(
  scope: ChatSearchScope,
  call: SearchAdapterCall,
  query: string,
  embedding: QueryEmbedResult,
): Promise<Array<HybridSearchResult>> {
  const options = {
    limit: MAX_CHATS,
    ...(scope.timeRange !== undefined && { timeRange: scope.timeRange }),
    ...(scope.chatId !== undefined && { chatId: scope.chatId }),
    ...('vector' in embedding && {
      vector: { queryVector: embedding.vector, modelKey: embedding.modelKey },
    }),
  };
  const normalized = normalizeForSearch(query);
  const likePattern = `%${normalized.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;

  return call.context.ownerDb.run(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = 3000`);
    const querySql = buildChatSearchQuery(
      call.context.userId,
      normalized,
      likePattern,
      options,
    );
    const rows = await tx.execute<HybridSearchResult>(querySql);

    return [...rows].map(toHybridSearchResult);
  });
}

async function queryPassages(
  candidates: ReadonlyArray<HybridSearchResult>,
  call: SearchAdapterCall,
): Promise<Array<GrepPassage>> {
  return call.context.ownerDb.run(async (tx) => {
    const output: Array<GrepPassage> = [];

    for (const candidate of candidates) {
      const chatLocator = `chat://${candidate.id}`;
      if (!call.admission.admit(chatLocator)) continue;

      const document = await hydrateCanonicalSearchCandidate(tx, call.context.userId, {
        chatId: candidate.id,
        bestDocumentId: candidate.bestDocumentId,
      });
      const message = document?.messages.find(
        (entry) => entry.visibleText.length > 0,
      );
      const item = {
        locator: chatLocator,
        kind: 'chat' as const,
        ...(candidate.title !== null && { title: candidate.title }),
      };

      if (message === undefined) {
        output.push({ locator: chatLocator, content: '', matches: [], item });
        continue;
      }

      output.push(queryPassage(chatLocator, item, message));
    }

    return output;
  });
}

function queryPassage(
  chatLocator: string,
  item: ChatCorpusItem,
  message: CanonicalSearchMessage,
): GrepPassage {
  const lineCount = Math.max(1, message.visibleText.split('\n').length);

  return {
    locator: `${chatLocator}/${message.messageSeq}:L1-${lineCount}`,
    content: clipCodePoints(message.visibleText, MAX_EXCERPT_CODE_POINTS),
    matches: [],
    item,
    header: {
      role: message.role,
      timestamp: message.timestamp.toISOString(),
    },
  };
}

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

  const patterns = compiled.compiled;
  const candidates = await findLiteralCandidates(scope, call);
  const hydrated = await hydrateLiteralCandidates(scope, call, candidates, patterns);

  return {
    outcome: 'indexed',
    passages: hydrated.passages,
    bytesRead: hydrated.bytesRead,
  };
}

async function findLiteralCandidates(
  scope: ChatSearchScope,
  call: SearchAdapterCall,
): Promise<Array<LiteralCandidate>> {
  const predicates = literalQueryPredicates(call.args.patterns);
  const range = scope.timeRange;
  const after = range?.after ? sql`AND m.created_at >= ${range.after}` : sql``;
  const before = range?.before ? sql`AND m.created_at < ${range.before}` : sql``;
  const chatFilter = scope.chatId ? sql`AND c.id = ${scope.chatId}` : sql``;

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
          ${chatFilter}
          AND (${predicates.content} OR ${predicates.title})
          AND EXISTS (
            SELECT 1 FROM messages AS m
            WHERE m.chat_id = c.id
              AND ${eligibleMessagePredicate('m')}
              ${after} ${before}
          )
        ORDER BY c.id, d.id
      ) AS candidate
      ORDER BY candidate.activity DESC, candidate.chat_id
      LIMIT ${MAX_CHATS}
    `);

    return [...rows];
  });
}

function literalQueryPredicates(
  patterns: ReadonlyArray<string>,
): LiteralQueryPredicates {
  const likePatterns = patterns.flatMap((pattern) => {
    const normalized = normalizeForSearch(pattern);

    return normalized.length === 0
      ? []
      : [`%${normalized.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`];
  });
  const content = likePredicates(
    likePatterns,
    (pattern) => sql`d.normalized_content ILIKE ${pattern} ESCAPE E'\\\\'`,
  );
  const title = likePredicates(
    likePatterns,
    (pattern) => sql`c.title ILIKE ${pattern} ESCAPE E'\\\\'`,
  );

  return { content, title };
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

async function hydrateLiteralCandidates(
  scope: ChatSearchScope,
  call: SearchAdapterCall,
  candidates: ReadonlyArray<LiteralCandidate>,
  patterns: CompiledGrepPatterns,
): Promise<{ passages: Array<GrepPassage>; bytesRead: number }> {
  return call.context.ownerDb.run(async (tx) => {
    const passages: Array<GrepPassage> = [];
    let bytesRead = 0;

    for (const candidate of candidates) {
      const chatLocator = `chat://${candidate.chat_id}`;
      if (!call.admission.admit(chatLocator)) continue;

      const item = {
        locator: chatLocator,
        kind: 'chat' as const,
        ...(candidate.title !== null && { title: candidate.title }),
      };
      const document = candidate.best_document_id === null
        ? null
        : await hydrateCanonicalSearchCandidate(tx, call.context.userId, {
            chatId: candidate.chat_id,
            bestDocumentId: candidate.best_document_id,
          });
      const chatResult = candidatePassages(document?.messages ?? [], scope, patterns, item);
      bytesRead += chatResult.bytesRead;
      passages.push(...chatResult.passages);

      if (chatResult.passages.length === 0 && titleMatches(candidate.title, patterns))
        passages.push({ locator: chatLocator, content: '', matches: [], item });
    }

    return { passages, bytesRead };
  });
}

function candidatePassages(
  messages: ReadonlyArray<CanonicalSearchMessage>,
  scope: ChatSearchScope,
  patterns: CompiledGrepPatterns,
  item: ChatCorpusItem,
): PassageBatch {
  const passages: Array<GrepPassage> = [];
  let bytesRead = 0;

  for (const message of messages) {
    bytesRead += Buffer.byteLength(message.visibleText, 'utf8');
    if (!isInRange(message.timestamp, scope.timeRange)) continue;

    const result = messagePassages(message, patterns, item, MAX_PASSAGES_PER_CHAT - passages.length);
    passages.push(...result.passages);
    if (result.truncated) break;
  }

  return { passages, bytesRead };
}

function messagePassages(
  message: CanonicalSearchMessage,
  patterns: CompiledGrepPatterns,
  item: ChatCorpusItem,
  limit: number,
): MessagePassageBatch {
  const lines = message.visibleText.split('\n');
  const hits = lines.flatMap((line, index) => patterns.matches(line) ? [index] : []);
  const windows = lineRanges(lines, hits);
  const selected = windows.slice(0, limit).map((window): GrepPassage => ({
    locator: `${item.locator}/${message.messageSeq}:L${window.start + 1}-${window.end}`,
    content: lines.slice(window.start, window.end).join('\n'),
    matches: hits
      .filter((line) => line >= window.start && line < window.end)
      .map((line) => line + 1),
    item,
    header: {
      role: message.role,
      timestamp: message.timestamp.toISOString(),
    },
  }));
  const truncated = windows.length > limit;

  if (truncated && selected.length > 0) {
    const last = selected.at(-1)!;
    selected[selected.length - 1] = { ...last, truncated: true };
  }

  return { passages: selected, truncated };
}

function titleMatches(title: string | null, patterns: CompiledGrepPatterns): boolean {
  return title !== null && Boolean(patterns.matches(title));
}

function isInRange(timestamp: Date, range: TimeRange | undefined): boolean {
  return (
    (range?.after === undefined || timestamp >= range.after) &&
    (range?.before === undefined || timestamp < range.before)
  );
}

function lineRanges(lines: ReadonlyArray<string>, matches: ReadonlyArray<number>) {
  const windows = matches
    .map((line) => ({ start: Math.max(0, line - 1), end: Math.min(lines.length, line + 2) }))
    .sort((left, right) => left.start - right.start);
  const merged: Array<{ start: number; end: number }> = [];

  for (const window of windows) {
    const previous = merged.at(-1);
    if (previous !== undefined && window.start <= previous.end) {
      previous.end = Math.max(previous.end, window.end);
    } else {
      merged.push({ ...window });
    }
  }

  return merged;
}

function clipCodePoints(value: string, maximum: number): string {
  const points = Array.from(value);

  return points.length <= maximum ? value : points.slice(0, maximum).join('');
}

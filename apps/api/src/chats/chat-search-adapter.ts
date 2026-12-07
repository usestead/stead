import { compileGrepPatterns } from '@workspace/native-file-tools';
import type { GrepPassage } from '@workspace/native-file-tools';
import { sql } from 'drizzle-orm';

import type {
  SearchAdapter,
  SearchAdapterCall,
  SearchProducerResult,
  ToolContext,
} from '../sdk';
import { buildChatSearchQuery, toHybridSearchResult } from './messages/chats-search-query';
import type { TimeRange } from './chats-search-scope';
import { eligibleMessagePredicate } from './message-eligibility';
import { parseChatDateWindow } from './date-window';
import { normalizeForSearch } from '../retrieval/text';
import type { HybridSearchResult } from '../retrieval/fusion';
import {
  hydrateCanonicalSearchCandidate,
  type CanonicalSearchCandidate,
} from '../search/chat/canonical-search-hydrator';

const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const MAX_CHATS = 50;
const MAX_PASSAGES_PER_CHAT = 20;
const MAX_EXCERPT_CODE_POINTS = 500;

type ChatScope = {
  readonly chatId?: string;
  readonly selector?: string;
  readonly timeRange?: TimeRange;
};

type CandidateRow = {
  chat_id: string;
  title: string | null;
  best_document_id: string | null;
};

function scopeParts(scope: string): ChatScope | undefined {
  if (!scope.startsWith('chat://')) return undefined;
  const rest = scope.slice('chat://'.length);
  if (rest.includes('/')) return undefined;
  const separator = rest.indexOf(':');
  const id = separator < 0 ? rest : rest.slice(0, separator);
  const selector = separator < 0 ? undefined : rest.slice(separator + 1);

  if (id !== '' && !CHAT_ID.test(id)) return undefined;
  if (selector !== undefined && !selector.startsWith('D')) return undefined;

  let timeRange: TimeRange | undefined;
  if (selector !== undefined) {
    const window = parseChatDateWindow(selector);
    timeRange = {
      ...window,
      constraint: 'required',
    };
  }

  return {
    ...(id !== '' && { chatId: id }),
    ...(selector !== undefined && { selector }),
    ...(timeRange !== undefined && { timeRange }),
  };
}

function invalidPath(message: string) {
  return { status: 'error' as const, type: 'invalid_path' as const, message };
}

function clipCodePoints(value: string, maximum: number): string {
  const points = Array.from(value);
  return points.length <= maximum ? value : points.slice(0, maximum).join('');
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

export const CHAT_SEARCH_ADAPTER: SearchAdapter = {
  scheme: 'chat',
  source: 'producer',
  modes: ['literal', 'query'],
  refuse(scope) {
    try {
      if (scopeParts(scope) !== undefined) return undefined;
    } catch (error) {
      return invalidPath(error instanceof Error ? error.message : 'Invalid Chat date selector.');
    }

    return invalidPath('A Chat search scope must be chat://, chat://<id>, or use a :D date window.');
  },
  project(scope) {
    const parsed = scopeParts(scope);
    const locator = parsed?.chatId ? `chat://${parsed.chatId}` : 'chat://';

    return { submitted: scope, prefix: locator };
  },
  async produce(mode, call) {
    const parsed = scopeParts(call.scope);
    if (parsed === undefined)
      return { outcome: 'unavailable', reason: 'not_found', passages: [] };

    if (!call.context.userId.trim())
      return { outcome: 'unavailable', reason: 'not_found', passages: [] };
    if (
      parsed.chatId &&
      !(await chatIsOwned(parsed.chatId, call.context))
    )
      return { outcome: 'unavailable', reason: 'not_found', passages: [] };

    if (mode === 'query') return queryChats(parsed, call);
    if (mode === 'literal') return literalChats(parsed, call);

    return { outcome: 'unavailable', reason: 'unsupported_mode', passages: [] };
  },
};

async function chatIsOwned(chatId: string, context: ToolContext): Promise<boolean> {
  return context.ownerDb.run(async (tx) => {
    const rows = await tx.execute<{ readonly id: string }>(sql`
      SELECT c.id
      FROM chats AS c
      WHERE c.id = ${chatId}
        AND c.owner_user_id = ${context.userId}
        AND current_setting('app.current_user_id', true) = ${context.userId}
      LIMIT 1
    `);

    return [...rows].length > 0;
  });
}
async function queryChats(
  scope: ChatScope,
  call: SearchAdapterCall,
): Promise<SearchProducerResult> {
  const query = call.args.query ?? '';
  const embedding = call.context.queryEmbedder
    ? await call.context.queryEmbedder.embedQueryForSearch('tool', query, call.context.abortSignal)
    : { fallback: 'no_model' as const };
  const fallback = 'fallback' in embedding ? embedding.fallback : 'no_model';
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
  const documents = await call.context.ownerDb.run(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = 3000`);
    const querySql = buildChatSearchQuery(call.context.userId, normalized, likePattern, options);
    const rows = await tx.execute<HybridSearchResult>(querySql);
    const candidates = [...rows].map(toHybridSearchResult);
    const output: Array<GrepPassage> = [];

    for (const candidate of candidates) {
      const rowCandidate: CanonicalSearchCandidate = {
        chatId: candidate.id,
        bestDocumentId: candidate.bestDocumentId,
      };
      const document = await hydrateCanonicalSearchCandidate(tx, call.context.userId, rowCandidate);
      const chatLocator = `chat://${candidate.id}`;
      const item = {
        locator: chatLocator,
        kind: 'chat' as const,
        ...(candidate.title !== null && { title: candidate.title }),
      };
      const message = document?.messages.find((entry) => entry.visibleText.length > 0);

      if (message === undefined) {
        output.push({ locator: chatLocator, content: '', matches: [], item });
        continue;
      }

      const lines = message.visibleText.split('\n');
      const lineCount = Math.max(1, lines.length);
      const excerpt = clipCodePoints(message.visibleText, MAX_EXCERPT_CODE_POINTS);
      output.push({
        locator: `${chatLocator}/${message.messageSeq}:L1-${lineCount}`,
        content: excerpt,
        matches: [],
        item,
        header: { role: message.role, timestamp: message.timestamp.toISOString() },
      });
    }

    return output;
  });

  return {
    outcome: fallback === 'no_model' ? 'full' as const : 'degraded' as const,
    ...(fallback !== 'no_model' && { reason: fallback }),
    passages: documents,
  };
}

async function literalChats(
  scope: ChatScope,
  call: SearchAdapterCall,
): Promise<SearchProducerResult> {
  const literal = call.args.patterns[0] ?? '';
  const compiled = compileGrepPatterns({
    patterns: [literal],
    literal: true,
    ignoreCase: call.args.ignoreCase,
  });
  if (!compiled.ok)
    return { outcome: 'unavailable', reason: 'invalid_pattern', passages: [] };

  const normalized = normalizeForSearch(literal);
  const likePattern = `%${normalized.replaceAll(/[\\%_]/g, String.raw`\\$&`)}%`;
  const candidates = await call.context.ownerDb.run(async (tx) => {
    await tx.execute(sql`SET LOCAL statement_timeout = 3000`);
    const range = scope.timeRange;
    const after = range?.after ? sql`AND m.created_at >= ${range.after}` : sql``;
    const before = range?.before ? sql`AND m.created_at < ${range.before}` : sql``;
    const chatFilter = scope.chatId ? sql`AND c.id = ${scope.chatId}` : sql``;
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
          AND (
            d.normalized_content ILIKE ${likePattern} ESCAPE E'\\\\\\\\'
            OR c.title ILIKE ${likePattern} ESCAPE E'\\\\\\\\'
          )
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

  const compiledPatterns = compiled.compiled;
  const hydrated = await call.context.ownerDb.run(async (tx) => {
    const output: Array<GrepPassage> = [];
    let bytesRead = 0;

    for (const candidate of candidates) {
      const chatLocator = `chat://${candidate.chat_id}`;
      const item = {
        locator: chatLocator,
        kind: 'chat' as const,
        ...(candidate.title !== null && { title: candidate.title }),
      };
      const titleMatches =
        candidate.title !== null &&
        compiledPatterns.matches(candidate.title) === true;
      const document =
        candidate.best_document_id === null
          ? null
          : await hydrateCanonicalSearchCandidate(tx, call.context.userId, {
              chatId: candidate.chat_id,
              bestDocumentId: candidate.best_document_id,
            });

      if (document === null) {
        if (titleMatches)
          output.push({ locator: chatLocator, content: '', matches: [], item });
        continue;
      }

      const chatPassages: Array<GrepPassage> = [];
      let capped = false;

      for (const message of document.messages) {
        bytesRead += Buffer.byteLength(message.visibleText, 'utf8');
        if (
          (scope.timeRange?.after &&
            message.timestamp < scope.timeRange.after) ||
          (scope.timeRange?.before &&
            message.timestamp >= scope.timeRange.before)
        )
          continue;

        const lines = message.visibleText.split('\\n');
        const hits = lines.flatMap((line, index) =>
          compiledPatterns.matches(line) === true ? [index] : [],
        );
        if (hits.length === 0) continue;

        for (const window of lineRanges(lines, hits)) {
          if (chatPassages.length === MAX_PASSAGES_PER_CHAT) {
            capped = true;
            break;
          }

          chatPassages.push({
            locator: `${chatLocator}/${message.messageSeq}:L${window.start + 1}-${window.end}`,
            content: lines.slice(window.start, window.end).join('\\n'),
            matches: hits
              .filter((line) => line >= window.start && line < window.end)
              .map((line) => line + 1),
            item,
            header: {
              role: message.role,
              timestamp: message.timestamp.toISOString(),
            },
          });
        }

        if (capped) break;
      }

      if (capped && chatPassages.length > 0) {
        const last = chatPassages.at(-1)!;
        chatPassages[chatPassages.length - 1] = { ...last, truncated: true };
      }

      if (chatPassages.length > 0) output.push(...chatPassages);
      else if (titleMatches)
        output.push({ locator: chatLocator, content: '', matches: [], item });
    }

    return { passages: output, bytesRead };
  });

  return {
    outcome: 'indexed',
    passages: hydrated.passages,
    bytesRead: hydrated.bytesRead,
  };
}

import type { GrepPassage } from '@workspace/native-file-tools';
import { sql } from 'drizzle-orm';

import type { Db } from '../../db/tenant-db.service';
import type { SearchAdapterCall, SearchProducerResult } from '../../sdk';
import type { QueryEmbedResult } from '../../search/chat-search-query-embedder';
import type {
  HybridSearchCandidate,
  HybridSearchResult,
} from '../../retrieval/fusion';
import {
  buildCanonicalSearchExcerpt,
  evaluateCanonicalLinePredicates,
  hydrateCanonicalSearchCandidate,
  matchCanonicalSearchPreview,
  type CanonicalSearchMessage,
  type CanonicalSearchPreviewPassage,
} from '../../search/chat';
import { normalizeForSearch } from '../../retrieval/text';
import type { ChatSearchScope } from './chat-search-adapter-producers';
import {
  buildChatSearchQuery,
  toHybridSearchResult,
} from '../messages/chats-search-query';

const MAX_QUERY_CHATS = 50;

type ChatCorpusItem = {
  readonly locator: string;
  readonly kind: 'chat';
  readonly title?: string;
};

type QueryCandidateRequest = {
  readonly tx: Db;
  readonly scope: ChatSearchScope;
  readonly candidate: HybridSearchCandidate;
  readonly call: SearchAdapterCall;
  readonly query: string;
  readonly allowVectorFallback: boolean;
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

  const passages = await queryPassages(
    scope,
    candidates,
    call,
    'vector' in embedding,
  );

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
): Promise<Array<HybridSearchCandidate>> {
  const options = {
    limit: MAX_QUERY_CHATS,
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

    const rows = await tx.execute<
      HybridSearchResult & Pick<HybridSearchCandidate, 'lexicalMatch'>
    >(querySql);

    return [...rows].map((row) => ({
      ...toHybridSearchResult(row),
      lexicalMatch: row.lexicalMatch,
    }));
  });
}

async function queryPassages(
  scope: ChatSearchScope,
  candidates: ReadonlyArray<HybridSearchCandidate>,
  call: SearchAdapterCall,
  allowVectorFallback: boolean,
): Promise<Array<GrepPassage>> {
  return call.context.ownerDb.run(async (tx) => {
    const output: Array<GrepPassage> = [];
    const query = call.args.query ?? '';

    for (const candidate of candidates) {
      const locator = `chat://${candidate.id}`;

      if (!call.admission.admit(locator)) continue;

      const passage = await queryCandidatePassage({
        tx,
        scope,
        candidate,
        call,
        query,
        allowVectorFallback,
      });

      if (passage !== null) output.push(passage);
    }

    return output;
  });
}

async function queryCandidatePassage({
  tx,
  scope,
  candidate,
  call,
  query,
  allowVectorFallback,
}: QueryCandidateRequest): Promise<GrepPassage | null> {
  const locator = `chat://${candidate.id}`;

  if (candidate.bestDocumentId === null)
    return titleOnlyPassage(locator, candidate.title);

  const document = await hydrateCanonicalSearchCandidate(
    tx,
    call.context.userId,
    { chatId: candidate.id, bestDocumentId: candidate.bestDocumentId },
  );

  if (document === null) return null;

  const inRange = {
    ...document,
    messages: document.messages.filter((message) =>
      isInRange(message.timestamp, scope.timeRange),
    ),
  };

  const matched = await matchCanonicalSearchPreview(
    inRange,
    query,
    (normalized, lines) =>
      evaluateCanonicalLinePredicates(tx, normalized, lines),
  );

  const item = chatItem(locator, candidate.title);

  if (matched !== null) return canonicalPassage(locator, item, matched);

  if (!allowVectorFallback || candidate.lexicalMatch) return null;

  const message = inRange.messages[0];

  return message === undefined
    ? null
    : vectorFallbackPassage(locator, item, message);
}

function chatItem(locator: string, title: string | null): ChatCorpusItem {
  return {
    locator,
    kind: 'chat',
    ...(title !== null && { title }),
  };
}

function titleOnlyPassage(locator: string, title: string | null): GrepPassage {
  const item = chatItem(locator, title);

  return {
    locator,
    content: '',
    matches: [],
    item,
  };
}

function canonicalPassage(
  locator: string,
  item: ChatCorpusItem,
  matched: CanonicalSearchPreviewPassage,
): GrepPassage {
  return {
    locator: `${locator}/${matched.message.messageSeq}:L${matched.offset + 1}-${matched.offset + matched.limit}`,
    content: buildCanonicalSearchExcerpt(matched),
    matches: [],
    item,
    header: {
      role: matched.message.role,
      timestamp: matched.message.timestamp.toISOString(),
    },
  };
}

function vectorFallbackPassage(
  locator: string,
  item: ChatCorpusItem,
  message: CanonicalSearchMessage,
): GrepPassage {
  const lineCount = Math.max(1, message.visibleText.split('\n').length);

  return {
    locator: `${locator}/${message.messageSeq}:L1-${lineCount}`,
    content: clipCodePoints(message.visibleText, 500),
    matches: [],
    item,
    header: {
      role: message.role,
      timestamp: message.timestamp.toISOString(),
    },
  };
}

function isInRange(
  timestamp: Date,
  range: ChatSearchScope['timeRange'],
): boolean {
  return (
    (range?.after === undefined || timestamp >= range.after) &&
    (range?.before === undefined || timestamp < range.before)
  );
}

function clipCodePoints(value: string, maximum: number): string {
  const points = Array.from(value);

  return points.length <= maximum ? value : points.slice(0, maximum).join('');
}

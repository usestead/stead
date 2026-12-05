/**
 * `web_search` objective ranking through the decision lane. A `results`
 * outcome whose whole set does not fit inline becomes one card per result —
 * `[k] title — host — snippet`, `k` being the zero-padded engine position — and
 * the shared ranking kernel judges each card against the objective, or against
 * the query without one. The ranked order is applied before every inline cut and
 * before the artifact is stored, so the inline head, the artifact text, its
 * findings, and the continuation line share one order.
 *
 * Before any of that, the call's received results are deduplicated by the
 * aggregate's grouping key, and, when a rank model is configured, the decision
 * key is replaced in every source-derived presentation field. Both steps run
 * even when the guard then skips ranking.
 */

import { oneLine } from '@workspace/native-file-tools';

import type { PresentationProtector } from '../../decisions/decisions.service';
import {
  rankCards,
  type RankCardsInput,
  type RankCardsResult,
} from '../../ranking/rank-cards';
import { WEB_SEARCH_RERANK_RUBRIC } from '../../ranking/rubrics';
import { type ToolContext } from '../types';
import {
  groupingKey,
  type RawAnswer,
  type RawCitation,
  type RawResult,
} from './engine';
import { type SearchChainSuccess } from './chain';
import { canonicalUrl } from './output';

/** One card's wire text stays under this many UTF-16 code units. */
export const WEB_SEARCH_RERANK_CARD_BOUND = 400;

/** What a ranked call stores under `display` beside its closed output shape. */
export type WebSearchRerankRecord = {
  /** The served model id, never the catalogue id. */
  readonly model: string;
  /** Every card key in the applied order. */
  readonly order: ReadonlyArray<string>;
  /** Judged key → score as the ranking model answered it. */
  readonly scores: Readonly<Record<string, number>>;
  readonly latencyMs: number;
  readonly costUsd: number | null;
};

type ResultsSource = Extract<SearchChainSuccess, { kind: 'results' }>;

/** The outcome of one rank attempt on a results source. */
export type WebSearchRanking =
  | {
      readonly status: 'ranked';
      readonly source: ResultsSource;
      readonly record: WebSearchRerankRecord;
    }
  | { readonly status: 'unavailable' };

/** The source with the call's results deduplicated and the key replaced. */
export function prepareSource(
  source: SearchChainSuccess,
  protector: PresentationProtector | undefined,
): SearchChainSuccess {
  const protect = protector ?? ((text: string): string => text);

  if (source.kind === 'answer') {
    return {
      ...source,
      answer: protect(source.answer),
      citations: protectCitations(source.citations, protect),
    };
  }

  return {
    ...source,
    results: deduplicate(
      source.results.map((result) => protectResult(result, protect)),
    ),
    ...(source.answers !== undefined && {
      answers: source.answers.map((answer): RawAnswer => ({
        ...answer,
        answer: protect(answer.answer),
        citations: protectCitations(answer.citations, protect),
      })),
    }),
  };
}

/**
 * The call's exact-key protector for the configured rerank model, obtained
 * before any source text is presented; absent without a model or a judge.
 */
export async function webSearchProtector(
  context: ToolContext,
): Promise<PresentationProtector | undefined> {
  const model = context.webSearch?.rerank?.model;

  if (model === undefined) return undefined;

  return context.decisions?.presentationProtector(model);
}

function protectResult(
  result: RawResult,
  protect: (text: string) => string,
): RawResult {
  return {
    ...result,
    title: protect(result.title),
    url: protect(result.url),
    ...(result.snippet !== undefined && { snippet: protect(result.snippet) }),
  };
}

function protectCitations(
  citations: ReadonlyArray<RawCitation>,
  protect: (text: string) => string,
): Array<RawCitation> {
  return citations.map((citation) => ({
    ...citation,
    url: protect(citation.url),
    ...(citation.title !== undefined && { title: protect(citation.title) }),
  }));
}

/**
 * The results with a result whose URL the output cannot keep removed and the
 * first spelling of each grouping key kept.
 */
function deduplicate(results: ReadonlyArray<RawResult>): Array<RawResult> {
  const seen = new Set<string>();
  const unique: Array<RawResult> = [];

  for (const result of results) {
    const url = canonicalUrl(result.url);

    if (url === undefined) continue;
    const key = groupingKey(url);

    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ ...result, url });
  }

  return unique;
}

/**
 * Rank the results of one call. Ordinary failure returns `unavailable`; an
 * abort of the enclosing call propagates so the runner
 * reports its own timeout or cancellation. Returns `undefined` when no judge is
 * available, in which case the call keeps its engine order without a note.
 */
export async function rankWebSearchResults(
  context: ToolContext,
  source: ResultsSource,
  objective: string | undefined,
  protector: PresentationProtector | undefined,
): Promise<WebSearchRanking | undefined> {
  const model = context.webSearch?.rerank?.model;
  const judge = context.decisions;

  if (model === undefined || judge === undefined) return undefined;

  const ranked = await rankSafely(context, {
    judge,
    model,
    runId: context.runId ?? '',
    chatId: context.chatId,
    tool: 'web_search',
    ...(objective !== undefined && { objective }),
    query: source.query,
    cards: cardsOf(source.results),
    cardBound: WEB_SEARCH_RERANK_CARD_BOUND,
    rubric: WEB_SEARCH_RERANK_RUBRIC,
    ...(protector !== undefined && { protector }),
    ...(context.abortSignal !== undefined && {
      abortSignal: context.abortSignal,
    }),
  });

  if (ranked === undefined || ranked.status === 'unavailable')
    return { status: 'unavailable' };

  return rankedOutcome(source, ranked);
}

/** The source in the judged order, with the record a ranked call stores. */
function rankedOutcome(
  source: ResultsSource,
  ranked: RankCardsResult,
): WebSearchRanking {
  return {
    status: 'ranked',
    // Every key is `p<canonical position>`, so the position is the key's digits.
    source: {
      ...source,
      results: ranked.order.map((key) => source.results[Number(key.slice(1))]),
    },
    record: {
      model: ranked.model,
      order: ranked.order,
      scores: ranked.scores,
      latencyMs: ranked.latencyMs,
      costUsd: ranked.costUsd,
    },
  };
}

/** One card per result, keyed `p<canonical position>` zero-padded to one width. */
function cardsOf(results: ReadonlyArray<RawResult>) {
  const width = String(results.length - 1).length;

  return results.map((result, index) => {
    const key = `p${String(index).padStart(width, '0')}`;

    return { key, text: cardText(key, result) };
  });
}

async function rankSafely(
  context: ToolContext,
  input: RankCardsInput,
): Promise<RankCardsResult | undefined> {
  try {
    return await rankCards(input);
  } catch (error) {
    // An enclosing timeout or cancellation belongs to the runner; any other
    // throw from a judge is a failed call, never a negative judgment.
    if (context.abortSignal?.aborted === true) throw error;

    return undefined;
  }
}

/** `[k] title — host — snippet`, each part on one line; the lane bounds it. */
function cardText(key: string, result: RawResult): string {
  const title = oneLine(result.title).trim() || oneLine(result.url);

  return [
    `[${key}] ${title}`,
    URL.parse(result.url)?.host,
    result.snippet === undefined ? undefined : oneLine(result.snippet),
  ]
    .filter((part): part is string => part !== undefined && part !== '')
    .join(' — ');
}

import { oneLine } from '@workspace/native-file-tools';
import {
  containsProtectedValueJson,
  redactProtectedString,
} from '@workspace/runtime-safety';
import type { DecisionJudge } from '../../decisions/decisions.service';
import { parseMachineLocator } from '../../locators/machine-locator';
import { rankCards } from '../../ranking/rank-cards';
import {
  GLOB_RANK_CARD_UNITS,
  GLOB_RERANK_RUBRIC,
} from '../../ranking/rubrics';
import type { ToolContext } from '../types';
import type { GlobEntry } from './walk';

type RankRequest = { readonly pattern: string; readonly objective?: string };

type GlobRank = {
  readonly entries: ReadonlyArray<GlobEntry>;
  readonly rankingUnavailable?: true;
};

// Load stored rank credentials before collecting names for presentation or storage.
export async function prepareGlobRank(
  context: ToolContext,
): Promise<DecisionJudge | undefined> {
  if (context.globRerank === undefined) return undefined;

  try {
    await context.decisions?.ready?.();

    return context.decisions;
  } catch {
    context.abortSignal?.throwIfAborted();

    return undefined;
  }
}

export async function rankGlob(
  context: ToolContext,
  request: RankRequest,
  entries: ReadonlyArray<GlobEntry>,
  judge: DecisionJudge | undefined,
): Promise<GlobRank> {
  const model = context.globRerank?.model;

  if (model === undefined) return { entries };

  const unavailable = { entries, rankingUnavailable: true } as const;

  if (judge === undefined) return unavailable;

  try {
    context.abortSignal?.throwIfAborted();

    const payload = protectedRequest(context, request, entries, {
      judge,
      model,
    });

    if (payload === undefined) return unavailable;

    const ranked = await rankCards({
      ...payload,
      judge,
      model,
      runId: context.runId ?? '',
      chatId: context.chatId,
      tool: 'glob',
      cardBound: GLOB_RANK_CARD_UNITS,
      rubric: GLOB_RERANK_RUBRIC,
      abortSignal: context.abortSignal,
    });

    if (ranked.status === 'unavailable') return unavailable;

    return { entries: ranked.order.map((key) => entries[Number(key)]) };
  } catch {
    context.abortSignal?.throwIfAborted();

    return unavailable;
  }
}

function protectedRequest(
  context: ToolContext,
  request: RankRequest,
  entries: ReadonlyArray<GlobEntry>,
  rank: { readonly judge: DecisionJudge; readonly model: string },
) {
  const protect = (text: string) =>
    rank.judge.protectText(
      rank.model,
      redactProtectedString(text, context.configuredCredentials),
    );

  const query = protect(request.pattern);

  const objective =
    request.objective === undefined ? undefined : protect(request.objective);

  const cards = entries.map((entry, index) => {
    const path = parseMachineLocator(entry.locator);

    if (path.kind !== 'path') throw new Error('Invalid admitted glob locator.');

    return {
      key: String(index),
      text: oneLine(protect(`${entry.kind} ${path.path}`)),
    };
  });

  const payload = { query, objective, cards };

  if (containsProtectedValueJson(payload, context.configuredCredentials))
    return undefined;

  return payload;
}

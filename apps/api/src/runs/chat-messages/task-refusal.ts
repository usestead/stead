/**
 * What a refused `task` call tells the model (subagents): one error type and
 * one sentence per reason, packaged as `runs/prompts/task-refusal.md`.
 */

import path from 'node:path';

import { loadPackagedTemplate } from '../../prompts/template-engine';
import { type ToolErrorResult } from '../../tools/types';

const REFUSAL_TYPES = {
  nested: 'unsupported_operation',
  no_run: 'executor_unavailable',
  archived: 'conflict',
  live_limit: 'rate_limited',
  limit_reached: 'rate_limited',
  cannot_start: 'unavailable',
  not_created: 'execution_failed',
} as const;

type TaskRefusalReason = keyof typeof REFUSAL_TYPES;

const renderRefusal = loadPackagedTemplate<
  { readonly [Reason in TaskRefusalReason]?: boolean } & {
    readonly limit?: number;
  }
>(path.resolve(__dirname, '..'), 'task-refusal');

/** `limit` is the bound that a `live_limit` or a `limit_reached` names. */
export function taskRefusal(
  reason: TaskRefusalReason,
  limit?: number,
): ToolErrorResult {
  return {
    status: 'error',
    type: REFUSAL_TYPES[reason],
    message: renderRefusal({
      [reason]: true,
      ...(limit !== undefined && { limit }),
    }),
  };
}

/**
 * What a refused `write` on a Chat locator tells the model (chat-messaging
 * D9): one error type and one sentence per reason, packaged as
 * `runs/prompts/chat-write-refusal.md`.
 */

import path from 'node:path';

import { CHAT_NOT_FOUND } from '../../chats/chat-locator';
import { loadPackagedTemplate } from '../../prompts/template-engine';
import { type ToolErrorResult } from '../../tools/types';

const REFUSAL_TYPES = {
  invalid_locator: 'invalid_path',
  replace: 'invalid_input',
  empty_content: 'invalid_input',
  no_run: 'executor_unavailable',
  not_allowed: 'not_allowed',
  own_chat: 'unsupported_operation',
  archived: 'conflict',
  no_owner_message: 'unavailable',
  cannot_start: 'unavailable',
  not_sent: 'execution_failed',
} as const;

type RefusalValues = {
  readonly [Reason in keyof typeof REFUSAL_TYPES]?: boolean;
} & { readonly limit_reached?: boolean; readonly limit?: number };

const renderRefusal = loadPackagedTemplate<RefusalValues>(
  path.resolve(__dirname, '..'),
  'chat-write-refusal',
);

export function chatWriteRefusal(
  reason: keyof typeof REFUSAL_TYPES,
): ToolErrorResult {
  return {
    status: 'error',
    type: REFUSAL_TYPES[reason],
    message: renderRefusal({ [reason]: true }),
  };
}

/** One result for an absent, a foreign, and a deleted Chat. */
export function chatNotFound(): ToolErrorResult {
  return { status: 'error', type: 'not_found', message: CHAT_NOT_FOUND };
}

/** The write chain already holds `limit` messages. */
export function writeChainLimitReached(limit: number): ToolErrorResult {
  return {
    status: 'error',
    type: 'rate_limited',
    message: renderRefusal({ limit_reached: true, limit }),
  };
}

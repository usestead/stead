import { z } from 'zod';

import { ChatLinkStore } from '../chat-links/chat-link-store';
import { parsePullRequestLink } from '../github/pull-request-link';
import { loadPackagedTemplate } from '../prompts/template-engine';
import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import {
  type InterruptFate,
  type Tool,
  type ToolContext,
  type ToolResult,
} from './types';

type LinkInput = { path: string };

type LinkFailure = 'invalid_path' | 'not_found' | 'archived' | 'limit';

const renderFailure = loadPackagedTemplate<Record<LinkFailure, boolean>>(
  __dirname,
  'link-failure',
);

const inputSchema = z.strictObject({ path: z.string().min(1) });

function failure(type: LinkFailure): ToolResult {
  return {
    status: 'error',
    type,
    message: renderFailure({
      invalid_path: type === 'invalid_path',
      not_found: type === 'not_found',
      archived: type === 'archived',
      limit: type === 'limit',
    }),
  };
}

/**
 * A read-only call cancels on an interrupt by default, but these calls write a
 * row: finishing keeps the reported result equal to what committed.
 */
const finishOnInterrupt = (): InterruptFate => 'finish';

function scopeOf(context: ToolContext) {
  return { chatId: context.chatId, ownerUserId: context.userId };
}

/**
 * `link` and `unlink` change only a Chat-owned record and send no GitHub
 * request, so they are read-only as `monitor` is (chat-links design D4).
 */
export const linkTool: Tool<LinkInput> = {
  id: 'link',
  description: loadPackagedToolDescription('link'),
  classification: 'read_only',
  interruptFate: finishOnInterrupt,
  inputSchema,
  async execute(context, input) {
    const target = parsePullRequestLink(input.path);

    if (target === undefined) return failure('invalid_path');

    const { runId } = context;

    if (runId === undefined) throw new Error('link runs only inside a Run');

    const result = await context.ownerDb.run((tx) =>
      new ChatLinkStore(tx).add(scopeOf(context), target, {
        origin: 'tool',
        runId,
      }),
    );

    return 'link' in result
      ? { status: 'success', url: result.link.url }
      : failure(result.status);
  },
};

export const unlinkTool: Tool<LinkInput> = {
  id: 'unlink',
  description: loadPackagedToolDescription('unlink'),
  classification: 'read_only',
  interruptFate: finishOnInterrupt,
  inputSchema,
  async execute(context, input) {
    const target = parsePullRequestLink(input.path);

    if (target === undefined) return failure('invalid_path');

    const result = await context.ownerDb.run((tx) =>
      new ChatLinkStore(tx).remove(scopeOf(context), target.linkKey),
    );

    return 'link' in result
      ? { status: 'success', url: result.link.url }
      : failure(result.status);
  },
};

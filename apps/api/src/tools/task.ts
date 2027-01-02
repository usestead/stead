import { z } from 'zod';

import { isString } from '@workspace/runtime-safety';

import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import { type Chat } from '../db/schema';
import { hostCapabilityTool } from './host-capability';
import { candidateId, type TurnToolCandidate } from './turn-tool-catalog';
import { type Tool, type ToolResult } from './types';

/** As long as an owner can make a Chat title. */
const TITLE_MAX_CHARS = 200;

const inputSchema = z.strictObject({
  title: z.string().trim().min(1).max(TITLE_MAX_CHARS),
  prompt: z.string().trim().min(1),
});

function renderText(result: ToolResult): string | undefined {
  return result.status === 'success' && isString(result['path'])
    ? `created subagent ${result['path']}`
    : undefined;
}

/**
 * Creates a subagent: a Chat of the same owner that starts work on `prompt` at
 * once (subagents). The call returns before that work ends; the final reply
 * comes back as a Chat-to-Chat message.
 */
export const taskTool: Tool<z.infer<typeof inputSchema>> = hostCapabilityTool({
  id: 'task',
  description: loadPackagedToolDescription('task'),
  classification: 'write_low_risk',
  inputSchema,
  renderText,
  // The Chat may exist after a failed commit, and nothing may create it twice.
  unknownOutcomeMessage:
    'Stead cannot tell whether the subagent was created. Do not repeat this call.',
  stopsRunOnUnknownOutcome: true,
  execute(context, input) {
    return (
      context.spawnSubagent?.(context, input) ?? {
        status: 'error',
        type: 'executor_unavailable',
        message: 'This process cannot create a subagent.',
      }
    );
  },
});

/** A subagent cannot create one, so the tool is not offered there. */
export function withoutNestedTask(
  chat: Pick<Chat, 'spawnedByRunId'>,
  candidates: ReadonlyArray<TurnToolCandidate>,
): ReadonlyArray<TurnToolCandidate> {
  return chat.spawnedByRunId === null
    ? candidates
    : candidates.filter((candidate) => candidateId(candidate) !== taskTool.id);
}

/** The legacy `grep` tool front end over the shared search core. */

import { renderGrepText } from '@workspace/native-file-tools';

import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import {
  evaluateGrepPermission,
  executeGrep as executeSearchCore,
  grepInputSchema,
  pageFixedReserve,
  refuseUnsearchableGrepScopes,
  type GrepArguments,
} from './search';
import { type Tool, type ToolContext, type ToolResult } from './types';

export { grepInputSchema, pageFixedReserve };

export const nativeGrepTool: Tool<GrepArguments> = {
  id: 'grep',
  classification: 'read_only',
  spill: 'tool',
  description: loadPackagedToolDescription('grep'),
  inputSchema: grepInputSchema,
  renderText: renderGrepText,
  admission: {
    refuse: refuseUnsearchableGrepScopes,
    evaluate: evaluateGrepPermission,
  },
  execute: (context, input) => executeGrep(context, input),
};
async function executeGrep(
  context: ToolContext,
  input: GrepArguments,
): Promise<ToolResult> {
  const result = await executeSearchCore(context, input);

  if (result.status !== 'success') return result;
  if (!Array.isArray(result.results)) return result;

  return {
    ...result,
    status: 'success',
    results: result.results.flatMap((item) => item.passages),
  };
}

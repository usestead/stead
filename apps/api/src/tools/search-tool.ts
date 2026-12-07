import { renderGrepText } from '@workspace/native-file-tools';
import { z } from 'zod';

import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import {
  evaluateGrepPermission,
  executeSearch,
  refuseUnsearchableGrepScopes,
  type GrepArguments,
} from './search';
import { type Tool, type ToolContext } from './types';
import { SEARCH_ADAPTER_POINT } from './search';

const patternSchema = z
  .string()
  .min(1)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 512, {
    message: 'Pattern must be at most 512 UTF-8 bytes.',
  });

export const searchInputSchema = z
  .strictObject({
    patterns: z.array(patternSchema).min(1).max(8).optional(),
    query: z.string().min(1).max(1000).optional(),
    scopes: z.array(z.string().min(1)).min(1).max(16).optional(),
    literal: z.boolean().optional(),
    ignoreCase: z.boolean().optional(),
    limit: z.number().int().min(1).max(20).optional(),
    objective: z.string().min(1).max(2000).optional(),
  })
  .superRefine((input, ctx) => {
    if ((input.patterns === undefined) === (input.query === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'Provide exactly one of patterns or query.' });
    }

    if (input.query !== undefined) {
      if (input.scopes === undefined) {
        ctx.addIssue({
          code: 'custom',
          message:
            'Query search requires scopes that support it; chat:// query search will be available in a later layer.',
        });
      }
      if (input.literal !== undefined || input.ignoreCase !== undefined || input.objective !== undefined) {
        ctx.addIssue({ code: 'custom', message: 'The query is the ranking key; literal, ignoreCase, and objective apply only to pattern search.' });
      }
    }
  });

export type SearchArguments = z.infer<typeof searchInputSchema>;

export const searchTool: Tool<SearchArguments> = {
  id: 'search',
  classification: 'read_only',
  spill: 'tool',
  description: loadPackagedToolDescription('search'),
  inputSchema: searchInputSchema,
  renderText: renderGrepText,
  admission: {
    refuse: refuseSearch,
    evaluate: (args, context) =>
      evaluateGrepPermission(args, context, 'search'),
  },
  execute: executeSearch,
};

function refuseSearch(
  args: SearchArguments,
  context: ToolContext,
) {
  const invalid = refuseUnsearchableGrepScopes(args, context);
  if (invalid !== undefined) return invalid;

  const scopes = args.scopes ?? (context.workspaceRoot?.current() ? [context.workspaceRoot.current()!] : []);
  const mode = args.query !== undefined ? 'query' : args.literal ? 'literal' : 'regex';
  const unsupported: Array<{ scope: string; modes: ReadonlyArray<string> }> = [];
  const adapters = SEARCH_ADAPTER_POINT.read();

  for (const scope of scopes) {
    const scheme = scope.includes('://')
      ? scope.slice(0, scope.indexOf('://')).toLowerCase()
      : 'host';
    const adapter = adapters.find((candidate) => candidate.scheme === scheme);
    if (adapter === undefined) {
      return {
        status: 'error' as const,
        type: 'invalid_path' as const,
        message: `Unsupported search scope scheme in "${scope}".`,
      };
    }
    if (!adapter.modes.includes(mode)) unsupported.push({ scope, modes: adapter.modes });
  }

  if (unsupported.length === 0) return undefined;
  const details = unsupported
    .map(({ scope, modes }) => `${scope} (supports ${modes.join(', ')})`)
    .join('; ');
  return {
    status: 'error' as const,
    type: 'unsupported_mode' as const,
    message: `Search mode "${mode}" is not supported by: ${details}.`,
  };
}

async function executeSearch(context: ToolContext, input: SearchArguments) {
  if (input.query !== undefined) {
    return { status: 'error' as const, type: 'unsupported_mode' as const, message: 'Query search is not supported by any currently registered search scope.' };
  }
  return executeGrep(context, {
    patterns: input.patterns!,
    ...(input.scopes === undefined ? {} : { scopes: input.scopes }),
    ...(input.literal === undefined ? {} : { literal: input.literal }),
    ...(input.ignoreCase === undefined ? {} : { ignoreCase: input.ignoreCase }),
    ...(input.limit === undefined ? {} : { limit: input.limit }),
    ...(input.objective === undefined ? {} : { objective: input.objective }),
  } satisfies GrepArguments);
}


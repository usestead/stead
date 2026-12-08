import { renderSearchText } from '@workspace/native-file-tools';
import { z } from 'zod';

import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import {
  evaluateGrepPermission,
  executeSearch as executeSearchCore,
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
      ctx.addIssue({
        code: 'custom',
        message: 'Provide exactly one of patterns or query.',
      });
    }

    if (input.query !== undefined) {
      if (input.scopes === undefined) {
        ctx.addIssue({
          code: 'custom',
          message:
            'Query search requires scopes that support it; chat:// query search will be available in a later layer.',
        });
      }

      if (
        input.literal !== undefined ||
        input.ignoreCase !== undefined ||
        input.objective !== undefined
      ) {
        ctx.addIssue({
          code: 'custom',
          message:
            'The query is the ranking key; literal, ignoreCase, and objective apply only to pattern search.',
        });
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
  renderText: renderSearchText,
  admission: {
    refuse: refuseSearch,
    evaluate: (args, context) =>
      evaluateGrepPermission(args, context, 'search'),
  },
  execute: executeSearch,
};

type SearchMode = 'query' | 'literal' | 'regex';

function searchMode(args: SearchArguments): SearchMode {
  if (args.query !== undefined) return 'query';

  return args.literal ? 'literal' : 'regex';
}

/** The scheme a scope names; a host path, relative path, or `file:` alias has none. */
function scopeScheme(scope: string): string {
  if (scope.startsWith('file:') || !scope.includes('://')) return '';

  return scope.slice(0, scope.indexOf('://')).toLowerCase();
}

function submittedScopes(
  args: SearchArguments,
  context: ToolContext,
): ReadonlyArray<string> {
  if (args.scopes) return args.scopes;

  const root = context.workspaceRoot?.current();

  return root ? [root] : [];
}

function refuseSearch(args: SearchArguments, context: ToolContext) {
  const mode = searchMode(args);
  const adapters = SEARCH_ADAPTER_POINT.read();
  const unsupported: Array<string> = [];

  for (const scope of submittedScopes(args, context)) {
    const adapter = adapters.find(
      (candidate) => candidate.scheme === scopeScheme(scope),
    );

    if (adapter === undefined) {
      if (!scope.includes('://')) continue;

      return {
        status: 'error' as const,
        type: 'invalid_path' as const,
        message: `Unsupported search scope scheme in "${scope}".`,
      };
    }

    if (!adapter.modes.includes(mode)) {
      unsupported.push(`${scope} (supports ${adapter.modes.join(', ')})`);
    }
  }

  if (unsupported.length > 0) {
    return {
      status: 'error' as const,
      type: 'unsupported_mode' as const,
      message: `Search mode "${mode}" is not supported by: ${unsupported.join('; ')}.`,
    };
  }

  return refuseUnsearchableGrepScopes(args, context);
}

async function executeSearch(context: ToolContext, input: SearchArguments) {
  if (input.query !== undefined) {
    return {
      status: 'error' as const,
      type: 'unsupported_mode' as const,
      message:
        'Query search is not supported by any currently registered search scope.',
    };
  }

  const coreInput: GrepArguments = { patterns: input.patterns! };

  if (input.scopes !== undefined) coreInput.scopes = input.scopes;

  if (input.literal !== undefined) coreInput.literal = input.literal;

  if (input.ignoreCase !== undefined) coreInput.ignoreCase = input.ignoreCase;

  if (input.limit !== undefined) coreInput.limit = input.limit;

  if (input.objective !== undefined) coreInput.objective = input.objective;

  return executeSearchCore(context, coreInput);
}

import { type GrepBudget } from '@workspace/native-file-tools';
import type { ToolContext } from '../../types';
import { defineExtensionPoint } from '../../../features/extension-point';
import type { LocatorContext } from '../../../machines/workspace-path';
import type { ProjectedGrepScope } from './grep-scope-projection';
import type { GrepReadAdmission } from './grep-admission';
import type { GrepSearchArguments } from './grep-machine';
import type { GrepToolError } from './grep-results';
import type { ScopeOutcome } from './grep-scope-shape';

export type SearchAdapterMode = 'regex' | 'literal' | 'query';

export type SearchAdapterCall = {
  readonly context: ToolContext;
  readonly scope: string;
  readonly index: number;
  readonly args: GrepSearchArguments;
  readonly budget: GrepBudget;
  readonly deadlineAt: number;
  readonly admission: GrepReadAdmission;
};

export type SearchAdapter = {
  /** Empty string identifies a scheme-less host path, never a parsed scheme. */
  readonly scheme: string;
  readonly modes: ReadonlyArray<SearchAdapterMode>;
  refuse(scope: string, rest: string): GrepToolError | undefined;
  project(scope: string, context: LocatorContext): ProjectedGrepScope;
  execute(
    mode: SearchAdapterMode,
    call: SearchAdapterCall,
  ): Promise<ScopeOutcome>;
};

function assertUniqueSchemes(adapters: ReadonlyArray<SearchAdapter>): void {
  const schemes = new Set<string>();

  for (const { scheme } of adapters) {
    if (schemes.has(scheme)) {
      throw new Error(
        `Search adapter registration failed: duplicate scheme "${scheme}".`,
      );
    }

    schemes.add(scheme);
  }
}

export const SEARCH_ADAPTER_POINT = defineExtensionPoint<SearchAdapter>(
  'search-adapters',
  { validate: assertUniqueSchemes },
);

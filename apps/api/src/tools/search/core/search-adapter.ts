import { type GrepBudget } from '@workspace/native-file-tools';
import type { ToolContext } from '../../types';
import { defineExtensionPoint } from '../../../features/extension-point';
import type { GrepReadAdmission } from './grep-admission';
import type { GrepSearchArguments } from './grep-machine';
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
  readonly scheme: string;
  readonly modes: ReadonlyArray<SearchAdapterMode>;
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

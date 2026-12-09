import type { GrepBudget, GrepPassage } from '@workspace/native-file-tools';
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
  readonly args: GrepSearchArguments & { readonly query?: string };
  readonly budget: GrepBudget;
  readonly deadlineAt: number;
  readonly admission: GrepReadAdmission;
};

type SearchAdapterBase = {
  /** Empty string identifies a scheme-less host path, never a parsed scheme. */
  readonly scheme: string;
  readonly modes: ReadonlyArray<SearchAdapterMode>;
  /** Scope selectors the core admits and translates before adapter refusal. */
  readonly filters?: ReadonlyArray<{
    readonly name: string;
    readonly token: string;
    readonly costClass: 'local-walk' | 'indexed' | 'remote';
    apply?(scope: string, value: string): string | undefined;
  }>;
  /** Notice carried whenever a result contains a passage from this scheme. */
  readonly contentNotice?: string;
  refuse(scope: string, rest: string): GrepToolError | undefined;
  project(scope: string, context: LocatorContext): ProjectedGrepScope;
};

export function searchPassageNotice(locator: string): string | undefined {
  for (const adapter of SEARCH_ADAPTER_POINT.read()) {
    const schemeLength = adapter.scheme.length;

    if (
      schemeLength > 0 &&
      locator.startsWith(adapter.scheme) &&
      locator.charCodeAt(schemeLength) === 58 &&
      locator.charCodeAt(schemeLength + 1) === 47 &&
      locator.charCodeAt(schemeLength + 2) === 47
    ) {
      return adapter.contentNotice;
    }
  }

  return undefined;
}

export function searchAdapterNoticeForReservation(): string | undefined {
  for (const adapter of SEARCH_ADAPTER_POINT.read()) {
    if (adapter.contentNotice !== undefined) return adapter.contentNotice;
  }

  return undefined;
}

export type SearchProducerResult = {
  readonly outcome:
    | 'complete'
    | 'indexed'
    | 'stopped'
    | 'full'
    | 'degraded'
    | 'unavailable';
  readonly reason?: string;
  readonly passages: ReadonlyArray<GrepPassage>;
  readonly bytesRead?: number;
};

export type SearchAdapter =
  | (SearchAdapterBase & {
      readonly source: 'walked';
      execute(
        mode: SearchAdapterMode,
        call: SearchAdapterCall,
      ): Promise<ScopeOutcome>;
    })
  | (SearchAdapterBase & {
      readonly source: 'producer';
      produce(
        mode: SearchAdapterMode,
        call: SearchAdapterCall,
      ): Promise<SearchProducerResult>;
    });

export type SearchProducerAdapter = Extract<
  SearchAdapter,
  { readonly source: 'producer' }
>;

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

export type ParsedSearchScope =
  | { readonly scope: string }
  | { readonly error: string };

/** Parse one declared `:name:value` selector before adapter-specific grammar. */
export function parseSearchScopeFilter(
  adapter: SearchAdapter,
  scope: string,
): ParsedSearchScope {
  const genericSelector = /:([a-z][a-z0-9_-]*):([^:]+)$/u.exec(scope);

  const dateSelector = genericSelector === null ? /:D(.+)$/u.exec(scope) : null;

  if (genericSelector === null && dateSelector === null) return { scope };

  const token = genericSelector?.[1] ?? 'D';
  const value = genericSelector?.[2] ?? dateSelector?.[1] ?? '';

  const filter = adapter.filters?.find(
    (candidate) => candidate.token === token,
  );

  if (filter === undefined)
    return {
      error: `Filter "${token}" is not declared by the ${adapter.scheme || 'host path'} search adapter.`,
    };

  if (filter.apply === undefined) return { scope };

  const base = genericSelector ? scope.slice(0, genericSelector.index) : scope;

  const expanded = filter.apply(base, value);

  return expanded === undefined
    ? { error: `Invalid value "${value}" for search filter "${token}".` }
    : { scope: expanded };
}

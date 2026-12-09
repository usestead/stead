import { defineExtensionPoint } from '../../features/extension-point';
import { contributionsTo } from '../../features/registry';
import type {
  EngineSettingValue,
  WebSearchEngineEntry,
} from '../../instance-config/web-search-config';
import type { Engine } from './engine';
import type { VendorFetch } from './http';
import type { EngineLimits } from './limits';

/** What a resolver reads from one engine entry. Every method takes a setting
 *  name of the entry, names the setting's config path in its error, and fails
 *  startup with an `InstanceConfigError`. */
export type WebSearchEngineSettingReader = {
  /** A required credential: interpolated, nonblank, joined to the redaction
   *  set. */
  secret(setting: string): string;
  /** An optional credential, absent when unset or resolved blank. */
  optionalSecret(setting: string): string | undefined;
  /** A required nonblank value that is not a credential. */
  string(setting: string): string;
  /** An optional value that is not a credential, absent when unset or blank. */
  optionalString(setting: string): string | undefined;
  /** A literal the schema holds to `allowed`, absent when unset. */
  literal<const T extends string>(
    setting: string,
    allowed: ReadonlyArray<T>,
  ): T | undefined;
  /** The `models[]` entry the setting names; fails on an unknown id. */
  model(setting: string): { readonly id: string; readonly wire?: string };
  /** Fails startup at the setting's path. */
  fail(setting: string, message: string): never;
};

export type WebSearchEngineDeps = { readonly fetch: VendorFetch };

/**
 * One `web_search` engine type. Features contribute them to
 * `WEB_SEARCH_ENGINE_POINT`: the loader resolves a `webSearch.engines` entry
 * through the definition of its `type`, and the tool builds the engine from
 * the resolved entry. `aggregate` is the tool's own construct, not a type.
 */
export type WebSearchEngineDefinition = {
  /** The entry's `type`, and the definition's id. */
  readonly type: string;
  /** The vendor's own query and result bounds. */
  readonly limits: EngineLimits;
  /** How the engine uses `recency`, as the catalog states it. */
  readonly recency: string;
  /** How the engine uses `objective`; absent when it ignores it. */
  readonly objective?: string;
  /** Whether the engine returns a cited answer instead of results. */
  readonly answers: boolean;
  /** Whether the engine sends a query's `site:` hosts as a domain filter
   *  rather than leaving them in the query text. */
  readonly mapsSiteToDomainFilter: boolean;
  /** The entry's type-specific fields, from its raw settings. */
  resolve(
    settings: WebSearchEngineSettingReader,
  ): Readonly<Record<string, EngineSettingValue>>;
  create(config: WebSearchEngineEntry, deps: WebSearchEngineDeps): Engine;
};

/**
 * Types a definition's settings once: `create` receives what `resolve`
 * returned, and refuses an entry of another type.
 */
export function defineWebSearchEngine<
  const Settings extends Readonly<Record<string, EngineSettingValue>>,
>(
  spec: Omit<WebSearchEngineDefinition, 'resolve' | 'create'> & {
    resolve(settings: WebSearchEngineSettingReader): Settings;
    create(
      config: WebSearchEngineEntry & Settings,
      deps: WebSearchEngineDeps,
    ): Engine;
  },
): WebSearchEngineDefinition {
  // The loader builds every entry of this type from `resolve`, so its type
  // decides its settings.
  const owns = (
    config: WebSearchEngineEntry,
  ): config is WebSearchEngineEntry & Settings => config.type === spec.type;

  return {
    ...spec,
    create(config, deps) {
      if (!owns(config)) {
        throw new Error(
          `web search engine "${spec.type}" cannot be built from a "${config.type}" entry`,
        );
      }

      return spec.create(config, deps);
    },
  };
}

/** A type names its entries in `webSearch.engines`, so it cannot repeat, and
 *  `aggregate` belongs to the tool. */
function assertUniqueTypes(
  definitions: ReadonlyArray<WebSearchEngineDefinition>,
): void {
  const types = new Set<string>(['aggregate']);

  for (const { type } of definitions) {
    if (types.has(type)) {
      throw new Error(
        `Web search engine registration failed: duplicate type "${type}".`,
      );
    }

    types.add(type);
  }
}

/** Where features add `web_search` engine types. */
export const WEB_SEARCH_ENGINE_POINT =
  defineExtensionPoint<WebSearchEngineDefinition>('web-search-engines', {
    validate: assertUniqueTypes,
  });

/** The registered definition of `type`, read at call time; undefined when no
 *  feature contributed one. */
export function findWebSearchEngine(
  type: string,
): WebSearchEngineDefinition | undefined {
  return contributionsTo(WEB_SEARCH_ENGINE_POINT).find(
    (definition) => definition.type === type,
  );
}

/** The definition of a resolved entry's type, which the loader admitted. */
export function webSearchEngine(type: string): WebSearchEngineDefinition {
  const definition = findWebSearchEngine(type);

  if (definition === undefined) {
    throw new Error(`Unknown web search engine type "${type}".`);
  }

  return definition;
}

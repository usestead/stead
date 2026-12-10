/** Operator `webSearch` configuration types (extend-web-search D7, D8). */

import type {
  RawToolRerankConfig,
  ToolRerankConfig,
} from './tool-config/tool-rerank-config';

/** A raw engine setting as the schema admits one: a literal, an
 *  interpolation token, a number, or `null` for an unset credential. */
export type RawEngineSettingValue = string | number | null | undefined;

/** A resolved engine setting. */
export type EngineSettingValue = string | number | undefined;

/**
 * The still-uninterpolated `webSearch` engine entry once schema-validated.
 * Every entry, an `aggregate` included, can carry a literal `description` of 1
 * to 200 characters on one line, which never interpolates. An engine entry's
 * other fields are the settings its type's definition reads.
 */
export type RawWebSearchEngineEntry =
  | {
      id: string;
      description?: string;
      type: string;
      /** A number or an interpolation token. */
      timeoutSeconds?: number | string;
      readonly [setting: string]: RawEngineSettingValue;
    }
  | {
      id: string;
      description?: string;
      type: 'aggregate';
      engines: Array<string>;
    };

/** The default `webSearch.fetchLimit`, before each vendor's own maximum. */
export const WEB_SEARCH_FETCH_LIMIT_DEFAULT = 20;

/** The still-uninterpolated operator `webSearch` section. */
export type RawWebSearchConfig = {
  engines: Array<RawWebSearchEngineEntry>;
  chain: Array<string>;
  /** Schema-validated integer of 1 to 100; no interpolation applies. */
  fetchLimit?: number;
  /** The tool's own rerank block; absent means no decision call. */
  rerank?: RawToolRerankConfig;
};

/**
 * One resolved engine entry: the fields every engine has, and the settings its
 * type's definition resolved, which only that definition reads.
 */
export type WebSearchEngineEntry = {
  id: string;
  /**
   * Operator-authored model-facing text the engine catalog shows, absent when
   * the operator sets none.
   */
  description?: string;
  /** A registered engine type, never `aggregate`. */
  type: string;
  /** Per-attempt deadline in seconds (default 60). */
  timeoutSeconds: number;
  readonly [setting: string]: EngineSettingValue;
};

/** Two or more distinct engine ids run concurrently and merged; an answer
 *  child also contributes its grounded answer. */
export type AggregateEngineConfig = {
  id: string;
  description?: string;
  type: 'aggregate';
  engines: ReadonlyArray<string>;
};

export type WebSearchEngineConfig =
  | WebSearchEngineEntry
  | AggregateEngineConfig;

/** An engine entry's `type` is an open string, so only this guard tells an
 *  aggregate apart. */
export function isAggregateEngine(
  engine: WebSearchEngineConfig,
): engine is AggregateEngineConfig {
  return engine.type === 'aggregate';
}

/** The raw counterpart of `isAggregateEngine`. */
export function isRawAggregateEngine(
  entry: RawWebSearchEngineEntry,
): entry is Extract<RawWebSearchEngineEntry, { type: 'aggregate' }> {
  return entry.type === 'aggregate';
}

/** Resolved operator `webSearch` section: engines and the ordered chain of their ids. */
export type WebSearchConfig = {
  engines: ReadonlyArray<WebSearchEngineConfig>;
  chain: ReadonlyArray<string>;
  /**
   * How many results each call asks its engines for before a vendor maximum
   * clamps it (tool-result-artifacts D9). The loader always resolves it; a
   * directly built config may omit it and takes the built-in default.
   */
  fetchLimit?: number;
  /**
   * Opt-in ranking of this call's results by a catalogue decision model. The
   * tool reads its own setting here; an absent block means it never asks the
   * lane.
   */
  rerank?: ToolRerankConfig;
};

/** What one engine type accepts from the model's `query` and `limit`. */
export type EngineLimits = {
  /** Absent when the vendor accepts every query the tool's own bound allows. */
  readonly query?: { readonly codePoints: number; readonly words?: number };
  /**
   * The vendor's maximum result count; absent when the vendor caps nothing. An
   * engine whose API takes no count parameter cuts to `limit` instead.
   */
  readonly results?: number;
};

/**
 * The tool's own `query` bound, in UTF-16 units: the schema and the descriptive
 * catalog both read it, so a change to one cannot leave the other stale.
 */
export const TOOL_QUERY_MAX = 1000;

/**
 * Whether a query fits an engine's limit before it sends any request. Lengths
 * are code points, so a surrogate pair counts once; a word is a run of
 * non-space characters.
 */
export function acceptsQuery(limits: EngineLimits, query: string): boolean {
  const limit = limits.query;

  if (limit === undefined) return true;

  if (Array.from(query).length > limit.codePoints) return false;

  return (
    limit.words === undefined ||
    (query.match(/\S+/gu)?.length ?? 0) <= limit.words
  );
}

/** The count to request: the call's `limit`, clamped to a vendor maximum. */
export function vendorCount(
  limits: { readonly results: number },
  limit: number,
): number {
  return Math.min(limit, limits.results);
}

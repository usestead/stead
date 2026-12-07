/**
 * Generic walk-port building blocks shared by corpus search adapters.
 */

import { type GrepToolError } from './grep-results';

/** What one scope path is on its own scheme, or the result that ends the call. */
export type ScopeProbe =
  | { readonly kind: 'file' | 'directory' | 'missing' }
  | { readonly result: GrepToolError };

/** The path two relative parts join to, with no separator for an empty part. */
export function joinedPath(prefix: string, rel: string): string {
  if (prefix.length === 0) return rel;

  if (rel.length === 0) return prefix;

  return `${prefix}/${rel}`;
}

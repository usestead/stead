import { type RawWebAdapters } from '../stead-config';
import { type RawToolRerankConfig } from './tool-rerank-config';

/** Schema-validated composite fields consumed from the raw tools block. */
export type RawToolsConfig = {
  webAdapters?: RawWebAdapters;
  artifacts?: { readonly maxBytes?: unknown } | null;
  bash?: {
    readonly backgroundAfterSeconds?: unknown;
  } | null;
  jobs?: {
    readonly maxSeconds?: unknown;
    readonly allowUnlimited?: unknown;
  } | null;
  glob?: { readonly rerank?: RawToolRerankConfig } | null;
  /** An absent or null object bounds nothing; the resolver narrows each leaf. */
  search?: {
    readonly maxFilesExamined?: unknown;
    readonly maxEntriesListed?: unknown;
    readonly maxBytesRead?: unknown;
    readonly maxFileBytes?: unknown;
    readonly rerank?: RawToolRerankConfig;
  } | null;
};

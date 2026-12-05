import type { SteadConfig } from '../../../instance-config/stead-config';
import type { CredentialResolver } from '../../../credential-store/credential-resolver';

import { loadInstanceConfig } from '../../../instance-config/config-loader';
import { resolveActiveEmbeddingBackend } from '../../embedding/resolve-active-embedding-backend';
import type { EmbeddingBackend } from '../../../retrieval/embedding-backend';

export type EvalEmbedBackend = {
  backend: EmbeddingBackend;
  modelKey: string;
  dimensions: number;
};

/** Evaluation uses the same account, wire, credential and header resolution as the worker. */
export function resolveEvalEmbedBackend(
  resolver: CredentialResolver | null = null,
): EvalEmbedBackend | undefined {
  let config: SteadConfig;

  try {
    config = loadInstanceConfig();
  } catch {
    return undefined;
  }

  const active = resolveActiveEmbeddingBackend(config, resolver);

  if (active === undefined) return undefined;

  return {
    backend: active.backend,
    modelKey: active.model.id,
    dimensions: active.model.dimensions,
  };
}

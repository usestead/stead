import {
  providerBaseUrl,
  resolveModelWire,
} from '../../instance-config/provider-routing';
import {
  type EmbeddingModelCatalogEntry,
  type ProviderConfig,
  type SteadConfig,
} from '../../instance-config/stead-config';
import { requestCredentialOf } from '../../credential-store/credential-request';
import type { CredentialResolver } from '../../credential-store/credential-resolver';
import type { EmbeddingBackend } from '../../retrieval/embedding-backend';
import {
  createOpenAIEmbeddingBackend,
  type OpenAIEmbeddingBackendConfig,
} from './openai-embedding-backend';

/**
 * Resolves the declared embedding model + its `providers[]` connection into
 * the adapter's config shape — the same "reuse an existing `providers[]`
 * entry" pattern `models/model-client-factory.ts` uses for chat models
 * (design D15: SearchModule builds the backend directly, no ModelsModule
 * import). `model.provider` and `search.chats.embeddingModelId` are both
 * validated against their targets at config-load time
 * (`instance-config/config-loader.ts`), so the "not found" branch below is
 * defensive, not reachable through normal boot.
 */
export function resolveEmbeddingBackendConfig(
  model: EmbeddingModelCatalogEntry,
  providers: ReadonlyArray<ProviderConfig>,
): OpenAIEmbeddingBackendConfig {
  const provider = providers.find((p) => p.id === model.provider);

  if (!provider) {
    throw new Error(
      `embeddingModels[${model.id}].provider: "${model.provider}" is not defined in providers[] — cannot build the embed backend`,
    );
  }

  resolveModelWire(
    provider,
    { kind: 'embedding', modelId: model.providerModelId, wire: model.wire },
    `embeddingModels[${model.id}]`,
  );

  const config: OpenAIEmbeddingBackendConfig = {
    providerModelId: model.providerModelId,
    dimensions: model.dimensions,
    batchSize: model.batchSize,
    baseUrl: providerBaseUrl(provider),
    headers: provider.headers,
    credential: requestCredentialOf(provider),
  };

  if (model.documentPrefix !== undefined) {
    config.documentPrefix = model.documentPrefix;
  }

  if (model.queryPrefix !== undefined) config.queryPrefix = model.queryPrefix;

  return config;
}

/**
 * The corpus's active embedding model and the backend built for it, or
 * `undefined` when `search.chats.embeddingModelId` is unset (the layer is off
 * by default). The loader validates the id against `embeddingModels[]`
 * (`instance-config/loader/search-models.ts`), so a missing entry is an
 * impossible state, not a configuration case.
 */
export function resolveActiveEmbeddingBackend(
  config: SteadConfig,
  resolver: CredentialResolver | null,
):
  | {
      readonly model: EmbeddingModelCatalogEntry;
      readonly backend: EmbeddingBackend;
    }
  | undefined {
  const modelId = config.search.chats.embeddingModelId;

  if (modelId === null) return undefined;

  const model = config.embeddingModels.find((entry) => entry.id === modelId);

  if (model === undefined) {
    throw new Error(
      `search.chats.embeddingModelId "${modelId}" is not in embeddingModels[]; the config loader should have rejected it`,
    );
  }

  return {
    model,
    backend: createOpenAIEmbeddingBackend(
      resolveEmbeddingBackendConfig(model, config.providers),
      { resolver },
    ),
  };
}

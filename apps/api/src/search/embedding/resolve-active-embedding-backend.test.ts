import { InstanceConfigError } from '@workspace/config-interpolation';
import { describe, expect, it, vi } from 'vitest';

import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import {
  type EmbeddingModelCatalogEntry,
  type ProviderConfig,
  type SteadConfig,
} from '../../instance-config/stead-config';
import { CredentialResolver } from '../../credential-store/credential-resolver';
import * as openaiBackend from './openai-embedding-backend';
import {
  resolveActiveEmbeddingBackend,
  resolveEmbeddingBackendConfig,
} from './resolve-active-embedding-backend';

const MODEL: EmbeddingModelCatalogEntry = {
  id: 'embed-a',
  provider: 'provider-a',
  providerModelId: 'text-embedding-3-small',
  dimensions: 3,
  batchSize: 32,
  distanceMetric: 'cosine',
};

const OTHER_MODEL: EmbeddingModelCatalogEntry = {
  ...MODEL,
  id: 'embed-b',
  providerModelId: 'text-embedding-3-large',
  dimensions: 8,
};

const PROVIDER: ProviderConfig = {
  id: 'provider-a',
  type: 'openai-responses',
  key: 'k',
  credential: null,
  baseUrl: null,
  headers: {},
};

function configWith(embeddingModelId: string | null): SteadConfig {
  return {
    ...BUILT_IN_DEFAULTS,
    providers: [PROVIDER],
    embeddingModels: [MODEL, OTHER_MODEL],
    search: {
      chats: { ...BUILT_IN_DEFAULTS.search.chats, embeddingModelId },
    },
  };
}

describe('resolveActiveEmbeddingBackend', () => {
  afterEach(() => vi.restoreAllMocks());

  it('picks the configured active model and builds its backend', () => {
    const backend = { embedQuery: vi.fn(), embedDocuments: vi.fn() };

    const spy = vi
      .spyOn(openaiBackend, 'createOpenAIEmbeddingBackend')
      .mockReturnValue(backend);

    const resolver = vi.mockObject(CredentialResolver.prototype);

    const active = resolveActiveEmbeddingBackend(
      configWith('embed-b'),
      resolver,
    );

    expect(active).toEqual({ model: OTHER_MODEL, backend });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toMatchObject({
      providerModelId: 'text-embedding-3-large',
      dimensions: 8,
    });
    expect(spy.mock.calls[0][1]).toEqual({ resolver });
  });

  it('is undefined, and builds nothing, when no model is configured', () => {
    const spy = vi.spyOn(openaiBackend, 'createOpenAIEmbeddingBackend');

    expect(
      resolveActiveEmbeddingBackend(configWith(null), null),
    ).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
  });

  it('throws when the id is not in embeddingModels[], which the loader forbids', () => {
    expect(() =>
      resolveActiveEmbeddingBackend(configWith('missing'), null),
    ).toThrow(/missing/);
  });
});

describe('resolveEmbeddingBackendConfig', () => {
  it('rejects a model whose provider is not declared', () => {
    expect(() =>
      resolveEmbeddingBackendConfig(
        { ...MODEL, provider: 'missing-provider' },
        [
          {
            id: 'provider-a',
            type: 'openai-responses',
            key: 'k',
            credential: null,
            baseUrl: null,
            headers: {},
          },
        ],
      ),
    ).toThrow(/missing-provider/);
  });

  it('rejects a Codex provider, which cannot back embeddings', () => {
    expect(() =>
      resolveEmbeddingBackendConfig({ ...MODEL, provider: 'codex' }, [
        {
          id: 'codex',
          type: 'openai-codex',
          credential: 'codex',
          headers: {},
        },
      ]),
    ).toThrow(InstanceConfigError);
  });
  it('rejects an anthropic-messages provider, which cannot back embeddings', () => {
    expect(() =>
      resolveEmbeddingBackendConfig({ ...MODEL, provider: 'anthropic' }, [
        {
          id: 'anthropic',
          type: 'anthropic-messages',
          key: 'sk-anthropic',
          credential: null,
          baseUrl: null,
          headers: {},
        },
      ]),
    ).toThrow(InstanceConfigError);
  });
});

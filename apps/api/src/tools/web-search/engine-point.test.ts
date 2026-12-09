import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { WebSearchEngineDefinition } from './engine-point';

// The setup file installs the built-ins, so each test loads fresh modules.
async function fresh() {
  vi.resetModules();

  const [point, feature, features, engines] = await Promise.all([
    import('../../features/extension-point.js'),
    import('../../features/feature.js'),
    import('../../features/registry.js'),
    import('./engine-point.js'),
  ]);

  const definition = (type: string) =>
    engines.defineWebSearchEngine({
      type,
      limits: {},
      recency: 'recency ignored',
      answers: false,
      mapsSiteToDomainFilter: false,
      resolve: () => ({}),
      create: () => () => Promise.resolve({ kind: 'empty' }),
    });

  const install = (
    ...definitions: ReadonlyArray<WebSearchEngineDefinition>
  ) => {
    features.installFeatures([
      feature.defineFeature({
        id: 'engines',
        contributes: definitions.map((contributed) =>
          point.contribute(engines.WEB_SEARCH_ENGINE_POINT, contributed),
        ),
      }),
    ]);
  };

  return { definition, engines, install };
}

describe('web search engine extension point', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('is the web-search-engines point', async () => {
    const { engines } = await fresh();

    expect(engines.WEB_SEARCH_ENGINE_POINT.id).toBe('web-search-engines');
  });

  it('finds a registered type and nothing for another', async () => {
    const { definition, engines, install } = await fresh();
    const brave = definition('brave');

    install(brave);

    expect(engines.findWebSearchEngine('brave')).toBe(brave);
    expect(engines.findWebSearchEngine('bing')).toBeUndefined();
    expect(() => engines.webSearchEngine('bing')).toThrow(
      'Unknown web search engine type "bing".',
    );
  });

  it('fails the install on a duplicate type', async () => {
    const { definition, install } = await fresh();

    expect(() => {
      install(definition('brave'), definition('brave'));
    }).toThrow('duplicate type "brave"');
  });

  it('fails the install on the aggregate type, which the tool owns', async () => {
    const { definition, install } = await fresh();

    expect(() => {
      install(definition('aggregate'));
    }).toThrow('duplicate type "aggregate"');
  });

  it('refuses to build an entry of another type', async () => {
    const { definition } = await fresh();

    expect(() =>
      definition('brave').create(
        { id: 'exa', type: 'exa', timeoutSeconds: 60 },
        { fetch: vi.fn() },
      ),
    ).toThrow('web search engine "brave" cannot be built from a "exa" entry');
  });
});

describe('built-in web search engines', () => {
  it('map site: hosts to a domain filter only where the vendor takes one', async () => {
    vi.resetModules();

    const [registry, { WEB_SEARCH_ENGINE_POINT }, { BUILT_IN_FEATURES }] =
      await Promise.all([
        import('../../features/registry.js'),
        import('./engine-point.js'),
        import('../../features.js'),
      ]);

    registry.installFeatures(BUILT_IN_FEATURES);
    const { contributionsTo } = registry;

    expect(
      contributionsTo(WEB_SEARCH_ENGINE_POINT)
        .filter((definition) => definition.mapsSiteToDomainFilter)
        .map(({ type }) => type)
        .sort(),
    ).toEqual(['exa', 'model-hosted', 'parallel', 'perplexity']);
  });
});

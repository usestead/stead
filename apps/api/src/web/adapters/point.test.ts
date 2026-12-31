import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { WebAdapterDefinition } from './point';

// The setup file installs the built-ins, so each test loads fresh modules.
async function fresh() {
  vi.resetModules();

  const [point, feature, features, adapters, definitions] = await Promise.all([
    import('../../features/extension-point.js'),
    import('../../features/feature.js'),
    import('../../features/registry.js'),
    import('./point.js'),
    import('./definitions.js'),
  ]);

  const [bluesky, npm] = definitions.BUILT_IN_WEB_ADAPTERS;

  const install = (
    ...contributed: ReadonlyArray<ReadonlyArray<WebAdapterDefinition>>
  ) => {
    features.installFeatures(
      contributed.map((list, index) =>
        feature.defineFeature({
          id: `f${String(index)}`,
          contributes: list.map((definition) =>
            point.contribute(adapters.WEB_ADAPTER_POINT, definition),
          ),
        }),
      ),
    );
  };

  return { adapters, features, install, bluesky, npm };
}

describe('web adapter extension point', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('lists adapters in feature order', async () => {
    const { adapters, install, bluesky, npm } = await fresh();

    install([npm], [bluesky]);

    expect(adapters.webAdapterDefinitions().map(({ name }) => name)).toEqual([
      'npm',
      'bluesky',
    ]);
  });

  it('fails the install on a duplicate name across features', async () => {
    const { install, npm } = await fresh();

    expect(() => {
      install([npm], [npm]);
    }).toThrow('duplicate name "npm"');
  });

  // Match order is behavior: a source goes to the first enabled adapter that
  // claims it. The github feature contributes its adapter first.
  it('installs the built-in adapters with github first', async () => {
    const { adapters, features } = await fresh();
    const { BUILT_IN_FEATURES } = await import('../../features.js');

    features.installFeatures(BUILT_IN_FEATURES);

    expect(adapters.webAdapterDefinitions().map(({ name }) => name)).toEqual([
      'github',
      'gitlab',
      'bluesky',
      'npm',
      'huggingface',
      'arxiv',
      'stackexchange',
      'crates',
      'hackernews',
      'doi',
      'discourse',
      'devto',
      'substack',
      'osv',
      'wikipedia',
      'telegram',
      'lobsters',
      'luma',
      'linkedin',
    ]);
  });

  it('throws from the reader before install', async () => {
    const { adapters } = await fresh();

    expect(() => adapters.webAdapterDefinitions()).toThrow('not installed');
  });
});

import type { Type } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { asDouble } from '../testing/support';

class FirstSource {}

class SecondSource {}

// The setup file installs the built-ins, so each test loads fresh modules.
async function fresh() {
  vi.resetModules();

  const [point, feature, features, sources, contribution] = await Promise.all([
    import('../features/extension-point.js'),
    import('../features/feature.js'),
    import('../features/registry.js'),
    import('./monitor-registry.js'),
    import('./monitor-source-point.js'),
  ]);

  const install = (...kinds: ReadonlyArray<[string, new () => object]>) => {
    features.installFeatures(
      kinds.map(([kind, provider], index) =>
        feature.defineFeature({
          id: `f${String(index)}`,
          contributes: [
            point.contribute(contribution.MONITOR_SOURCE_POINT, {
              kind,
              provider,
            }),
          ],
        }),
      ),
    );
  };

  return { install, createMonitorSources: sources.createMonitorSources };
}

describe('monitor source extension point', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('builds the sources from the contributions, in contribution order', async () => {
    const { install, createMonitorSources } = await fresh();

    install(['first', FirstSource], ['second', SecondSource]);

    const created: Array<unknown> = [];

    const moduleRef = asDouble<ModuleRef>({
      create: <T>(provider: Type<T>) => {
        created.push(provider);

        return Promise.resolve(new provider());
      },
    });

    const sources = await createMonitorSources(moduleRef);

    expect(created).toEqual([FirstSource, SecondSource]);
    expect(sources.map((source) => source.constructor)).toEqual([
      FirstSource,
      SecondSource,
    ]);
  });

  it('refuses a contribution whose provider is not a class', async () => {
    const { install, createMonitorSources } = await fresh();

    install(['first', asDouble<new () => object>({})]);

    expect(() =>
      createMonitorSources(asDouble<ModuleRef>({ create: vi.fn() })),
    ).toThrow('Monitor source "first" has no provider class.');
  });

  it('fails the install on a duplicate kind', async () => {
    const { install } = await fresh();

    expect(() => {
      install(['bash', FirstSource], ['bash', SecondSource]);
    }).toThrow('duplicate kind "bash"');
  });
});

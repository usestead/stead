import { describe, expect, it, vi } from 'vitest';

import { BUILT_IN_FEATURES } from './features';
import { registeredTools } from './tools/registry';

describe('BUILT_IN_FEATURES', () => {
  it('advertises the built-in tools in the order the harness always has', () => {
    expect(registeredTools().map(({ id }) => id)).toEqual([
      'read',
      'edit',
      'write',
      'search',
      'bash',
      'stop',
      'wait',
      'monitor',
      'link',
      'unlink',
      'report',
      'enter_workspace',
      'exit_workspace',
      'glob',
      'web_search',
      'schedule',
      'unschedule',
    ]);
  });

  it('installs the other features without the glob contribution', async () => {
    vi.resetModules();
    const { BUILT_IN_FEATURES: features } = await import('./features.js');
    const { installFeatures } = await import('./features/registry.js');
    const { registeredTools: tools } = await import('./tools/registry.js');

    installFeatures(features.filter(({ id }) => id !== 'glob'));
    expect(tools().map(({ id }) => id)).toEqual(
      registeredTools()
        .map(({ id }) => id)
        .filter((id) => id !== 'glob'),
    );
  });

  it('lists each feature once', () => {
    const ids = BUILT_IN_FEATURES.map(({ id }) => id);

    expect(new Set(ids).size).toBe(ids.length);
  });
});

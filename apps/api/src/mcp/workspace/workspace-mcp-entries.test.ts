import { describe, expect, it } from 'vitest';

import { collisionOf, isOperatorName } from './workspace-mcp-entries';

const oauthEntry = {
  id: 'docs',
  state: 'configured' as const,
  definition: { url: 'https://mcp.example/mcp', oauth: {} },
  protectedValues: [],
};

const plainEntry = {
  id: 'docs',
  state: 'configured' as const,
  definition: {
    transport: 'machine' as const,
    machine: 'devl',
    root: '/srv/work',
    server: 'docs',
    kind: 'http' as const,
  },
  protectedValues: [],
};

describe('isOperatorName', () => {
  it('matches an operator server id in any ASCII case, and only that id', () => {
    expect(isOperatorName('docs', ['DOCS'])).toBe(true);
    expect(isOperatorName('docs', ['docs'])).toBe(true);
    expect(isOperatorName('docs', ['other', 'docs2'])).toBe(false);
    expect(isOperatorName('docs', [])).toBe(false);
  });
});

describe('collisionOf', () => {
  it('A Workspace entry with oauth never shadows: an equal or case-folded id is name_collision', () => {
    expect(collisionOf(oauthEntry, { operator: ['docs'], declared: [] })).toBe(
      'name_collision',
    );
    expect(collisionOf(oauthEntry, { operator: ['Docs'], declared: [] })).toBe(
      'name_collision',
    );
    expect(
      collisionOf(oauthEntry, { operator: ['other'], declared: [] }),
    ).toBeUndefined();
  });

  it('A plain entry shadows an equal id and collides only with a case-only spelling', () => {
    expect(
      collisionOf(plainEntry, { operator: ['docs'], declared: [] }),
    ).toBeUndefined();
    expect(collisionOf(plainEntry, { operator: ['Docs'], declared: [] })).toBe(
      'case-only collision with an operator server',
    );
  });

  it('A Workspace server cannot take a declared id, in any ASCII case', () => {
    for (const entry of [plainEntry, oauthEntry]) {
      expect(collisionOf(entry, { operator: [], declared: ['DOCS'] })).toBe(
        'name_collision',
      );
    }
  });
});

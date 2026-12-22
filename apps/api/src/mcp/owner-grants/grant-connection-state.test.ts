import { describe, expect, it } from 'vitest';

import type { OwnerGrantSummary } from '../../credential-store/mcp-grants';
import { grantConnectionState } from './grant-connection-state';

const KEY = {
  resource: 'https://mcp.example/mcp',
  issuer: 'https://auth.example',
};

const grant = (state: OwnerGrantSummary['state']): OwnerGrantSummary => ({
  id: 'grant-1',
  ...KEY,
  state,
  expiresAt: null,
});

describe('grantConnectionState', () => {
  it.each([
    ['active', 'active'],
    ['needs login', 'needs login'],
    ['key missing', 'needs login'],
  ] as const)('a grant that is %s shows %s', (state, shown) => {
    expect(grantConnectionState([grant(state)], KEY)).toBe(shown);
  });

  it.each([
    ['another issuer', { ...KEY, issuer: 'https://other.example' }],
    ['another resource', { ...KEY, resource: 'https://mcp.example/other' }],
    ['no recorded key', { resource: null, issuer: null }],
  ])('a grant of %s is not stored', (_name, key) => {
    expect(grantConnectionState([grant('active')], key)).toBe('not stored');
  });
});

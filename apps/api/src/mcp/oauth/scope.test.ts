import { describe, expect, it } from 'vitest';

import { unionScope, validChallengeScope } from './scope';

describe('validChallengeScope', () => {
  it.each(['read', 'read write', 'a:b c/d', 'x'.repeat(1024)])(
    'accepts %s',
    (scope) => {
      expect(validChallengeScope(scope)).toBe(scope);
    },
  );

  it.each([
    undefined,
    '',
    ' read',
    'read ',
    'read  write',
    'read "write"',
    String.raw`read\write`,
    'read\nwrite',
    'café',
    'x'.repeat(1025),
  ])('ignores %j', (scope) => {
    expect(validChallengeScope(scope)).toBeUndefined();
  });
});

describe('unionScope', () => {
  it('joins the tokens once, the first scope first', () => {
    expect(unionScope('read write', 'write admin')).toBe('read write admin');
    expect(unionScope(undefined, 'write')).toBe('write');
    expect(unionScope('read', undefined)).toBe('read');
    expect(unionScope(undefined, undefined)).toBeUndefined();
  });
});

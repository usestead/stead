import { describe, expect, it } from 'vitest';

import { validChallengeScope } from './scope';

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

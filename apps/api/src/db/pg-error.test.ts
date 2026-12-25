import { pgErrorCode, violatesUnique } from './pg-error';

describe('pgErrorCode', () => {
  it('reads a direct .code', () => {
    expect(pgErrorCode({ code: '23505' })).toBe('23505');
  });

  it('reads .cause.code when .code is absent', () => {
    expect(pgErrorCode({ cause: { code: '40001' } })).toBe('40001');
  });

  it('prefers a direct .code over a nested .cause.code', () => {
    expect(pgErrorCode({ code: '23505', cause: { code: '40001' } })).toBe(
      '23505',
    );
  });

  it('returns undefined for a non-record error', () => {
    expect(pgErrorCode('not an object')).toBeUndefined();
    expect(pgErrorCode(null)).toBeUndefined();
    expect(pgErrorCode(undefined)).toBeUndefined();
  });

  it('returns undefined when neither .code nor .cause.code is a string', () => {
    expect(pgErrorCode(new Error('plain'))).toBeUndefined();
    expect(pgErrorCode({ code: 500 })).toBeUndefined();
    expect(pgErrorCode({ cause: { code: 500 } })).toBeUndefined();
    expect(pgErrorCode({ cause: 'not a record' })).toBeUndefined();
  });
});

describe('violatesUnique', () => {
  const violation = { code: '23505', constraint_name: 'one_answer' };

  it.each([
    ['the driver error', violation, true],
    ['a wrapped driver error', { message: 'failed', cause: violation }, true],
    ['another index', { ...violation, constraint_name: 'other' }, false],
    ['another failure', { ...violation, code: '23514' }, false],
    ['an error without a code', new Error('one_answer'), false],
    ['no record', 'one_answer', false],
  ])('%s: %o', (_case, error, expected) => {
    expect(violatesUnique(error, 'one_answer')).toBe(expected);
  });
});

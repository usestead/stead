import { describe, expect, it } from 'vitest';

import {
  groupGrepResults,
  invalidInputResult,
  invalidPathResult,
  invalidPatternResult,
  isGrepToolError,
  machineUnsupportedResult,
  notFoundResult,
  unsupportedGlobResult,
} from './grep-results';

describe('grep results', () => {
  it('narrows only the error half of a tool result', () => {
    expect(isGrepToolError(invalidInputResult('x'))).toBe(true);
    expect(
      isGrepToolError({ status: 'success', results: [], complete: true }),
    ).toBe(false);
  });

  it('spells each refusal the model is told to act on', () => {
    expect(invalidPatternResult(2, 'bad')).toEqual({
      status: 'error',
      type: 'invalid_pattern',
      message: 'Pattern 2: bad',
    });
    expect(invalidPathResult('x')).toEqual({
      status: 'error',
      type: 'invalid_path',
      message: 'x',
    });
    expect(unsupportedGlobResult('{')).toEqual({
      status: 'error',
      type: 'invalid_path',
      message:
        'The glob operator `{` is not supported; write `*`, `**`, and `?` instead.',
    });
    expect(notFoundResult()).toEqual({
      status: 'error',
      type: 'not_found',
      message: 'File not found.',
    });
  });

  it('names the missing Machine surface its own layer owns', () => {
    expect(machineUnsupportedResult()).toEqual({
      status: 'error',
      type: 'invalid_path',
      message: 'Machine locators are not available on this process.',
    });
  });

  it('groups passages by corpus item without changing their order', () => {
    const passages = [
      { locator: 'kb://space/a:L1-1', content: 'a', matches: [1] },
      { locator: 'kb://space/a:L3-3', content: 'again', matches: [3] },
      { locator: 'skill://guide/b:L1-1', content: 'b', matches: [1] },
      { locator: '/repo/c:L1-1', content: 'c', matches: [1] },
    ];

    expect(
      groupGrepResults({
        status: 'success',
        results: passages,
        complete: true,
        warnings: [],
      }),
    ).toEqual({
      status: 'success',
      results: [
        {
          locator: 'kb://space/a',
          kind: 'knowledge',
          passages: [passages[0], passages[1]],
        },
        { locator: 'skill://guide/b', kind: 'skill', passages: [passages[2]] },
        { locator: '/repo/c', kind: 'file', passages: [passages[3]] },
      ],
      complete: true,
      warnings: [],
    });
  });
  it('starts a new item for a non-consecutive file run', () => {
    const passages = [
      { locator: '/repo/app.js:L1-1', content: 'app first', matches: [1] },
      { locator: '/repo/zeta.js:L1-1', content: 'zeta', matches: [1] },
      { locator: '/repo/app.js:L3-3', content: 'app again', matches: [3] },
    ];

    const grouped = groupGrepResults({
      status: 'success',
      results: passages,
      complete: true,
    });

    expect(grouped).toMatchObject({
      status: 'success',
      results: [
        { locator: '/repo/app.js', passages: [passages[0]] },
        { locator: '/repo/zeta.js', passages: [passages[1]] },
        { locator: '/repo/app.js', passages: [passages[2]] },
      ],
    });

    if (grouped.status === 'success')
      expect(grouped.results.flatMap((item) => item.passages)).toEqual(
        passages,
      );
  });
});

import { parseMergeRequestLink } from './merge-request-link';

const MR = 'https://gitlab.com/G/Sub/p/-/merge_requests/7';

describe('parseMergeRequestLink', () => {
  it.each([
    MR,
    `${MR}?tab=1#note_1`,
    'https://gitlab.com/G/Sub/p/merge_requests/7',
  ])('stores %s in the current form', (text) => {
    expect(parseMergeRequestLink(text)).toEqual({
      url: MR,
      linkKey: 'https://gitlab.com/g/sub/p/-/merge_requests/7',
      project: 'G/Sub/p',
      number: 7,
    });
  });

  it('accepts the largest number and refuses the next', () => {
    const at = (n: number) => `https://gitlab.com/g/p/-/merge_requests/${n}`;

    expect(parseMergeRequestLink(at(2_147_483_647))?.number).toBe(
      2_147_483_647,
    );
    expect(parseMergeRequestLink(at(2_147_483_648))).toBeUndefined();
  });

  it.each([
    'not a URL',
    `${MR}/diffs`,
    'https://gitlab.com/g/p/-/issues/7',
    'https://gitlab.example.com/g/p/-/merge_requests/7',
    'https://github.com/o/r/pull/7',
  ])('refuses %s', (text) => {
    expect(parseMergeRequestLink(text)).toBeUndefined();
  });
});

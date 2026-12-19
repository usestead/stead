import { parsePullRequestLink } from './pull-request-link';

describe('parsePullRequestLink', () => {
  it('makes a copied comment URL the pull request URL', () => {
    expect(
      parsePullRequestLink(
        'https://github.com/usestead/stead/pull/7?tab=1#issuecomment-1',
      ),
    ).toEqual({
      url: 'https://github.com/usestead/stead/pull/7',
      linkKey: 'https://github.com/usestead/stead/pull/7',
    });
  });

  it('keeps the spelling in the URL and lowercases the link key', () => {
    expect(
      parsePullRequestLink('https://github.com/Usestead/Stead.JS/pull/7'),
    ).toEqual({
      url: 'https://github.com/Usestead/Stead.JS/pull/7',
      linkKey: 'https://github.com/usestead/stead.js/pull/7',
    });
  });

  it('gives two spellings one link key', () => {
    expect(
      parsePullRequestLink('https://github.com/Usestead/Stead/pull/7')?.linkKey,
    ).toBe(
      parsePullRequestLink('https://github.com/usestead/stead/pull/7')?.linkKey,
    );
  });

  it('accepts the largest GraphQL Int', () => {
    expect(
      parsePullRequestLink('https://github.com/usestead/stead/pull/2147483647')
        ?.url,
    ).toBe('https://github.com/usestead/stead/pull/2147483647');
  });

  it.each([
    [
      'a pull request sub-page',
      'https://github.com/usestead/stead/pull/7/files',
    ],
    ['an issue URL', 'https://github.com/usestead/stead/issues/7'],
    [
      'a number above the limit',
      'https://github.com/usestead/stead/pull/2147483648',
    ],
    ['a repository URL', 'https://github.com/usestead/stead'],
    ['another host', 'https://gitlab.com/usestead/stead/pull/7'],
    ['plain http', 'http://github.com/usestead/stead/pull/7'],
    ['text that is no URL', 'usestead/stead#7'],
  ])('refuses %s', (_name, text) => {
    expect(parsePullRequestLink(text)).toBeUndefined();
  });
});

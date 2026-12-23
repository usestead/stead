import { storableJson, storableText } from './storable-json';

describe('storableText', () => {
  it.each([
    ['a NUL', 'a\u0000b', 'a\uFFFDb'],
    ['a lone high surrogate', 'a\uD83Db', 'a\uFFFDb'],
    ['a lone low surrogate', '\uDE00b', '\uFFFDb'],
    ['a reversed pair', '\uDE00\uD83D', '\uFFFD\uFFFD'],
  ])('replaces %s', (_, text, expected) => {
    expect(storableText(text)).toBe(expected);
  });

  it('keeps every other character', () => {
    const text = '\u0001\u001B[0m\u{1F600}\uD7FF\uE000\uFFFD\\u0000';

    expect(storableText(text)).toBe(text);
  });
});

describe('storableJson', () => {
  it('replaces inside nested values and object keys', () => {
    expect(storableJson({ 'k\u0000': ['a\u0000', { n: 1, x: null }] })).toEqual(
      { 'k\uFFFD': ['a\uFFFD', { n: 1, x: null }] },
    );
  });
});

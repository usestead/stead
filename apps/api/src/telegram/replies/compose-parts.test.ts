import {
  composeParts,
  divideText,
  MAX_PARTS,
  MESSAGE_LIMIT,
} from './compose-parts';

const REST = '\n\nThe rest of this reply is in Stead.';

/** A pseudorandom text of lines, long words, and characters outside the BMP. */
function sampleText(seed: number): string {
  let state = seed;

  const next = (bound: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;

    return state % bound;
  };

  const pieces = ['a', ' ', '\n', '\n\n', '😀', '👩‍👩‍👧', 'word', 'é'];

  return Array.from(
    { length: next(120) },
    () => pieces[next(pieces.length)] ?? '',
  ).join('');
}

describe('divideText', () => {
  // No property test library is installed; the seeds make each case repeatable.
  it('keeps the text, the limit, and each character whole', () => {
    for (let seed = 1; seed <= 2000; seed += 1) {
      const text = sampleText(seed);
      const limit = 2 + (seed % 30);
      const parts = divideText(text, limit);

      expect(parts.join(''), `seed ${seed}`).toBe(text);

      for (const part of parts) {
        expect(part.length, `seed ${seed}`).toBeLessThanOrEqual(limit);
        // A lone surrogate does not survive UTF-8.
        expect(Buffer.from(part).toString(), `seed ${seed}`).toBe(part);
      }

      // A next part starts a line, unless the last line did not fit.
      for (const part of parts.slice(0, -1)) {
        if (!part.endsWith('\n'))
          expect(part.includes('\n'), `seed ${seed}`).toBe(false);
      }
    }
  });

  it.each([
    ['abc', 3, ['abc']],
    ['abcd', 3, ['abc', 'd']],
    ['ab\ncd', 3, ['ab\n', 'cd']],
    ['a\nb\ncd', 5, ['a\nb\n', 'cd']],
    ['abc\nd', 3, ['abc', '\nd']],
    ['ab😀c', 3, ['ab', '😀c']],
    ['', 3, ['']],
  ])('divides %j at %i', (text, limit, parts) => {
    expect(divideText(text, limit)).toEqual(parts);
  });
});

describe('composeParts', () => {
  const line = `${'x'.repeat(999)}\n`;

  it('has the limits of the Bot API and of the channel', () => {
    expect(MESSAGE_LIMIT).toBe(4096);
    expect(MAX_PARTS).toBe(5);
  });

  it('leaves room for a heading only in the first message', () => {
    const text = 'x'.repeat(4096 * 5 - 402);
    const parts = composeParts([text], 'Plans');
    expect(parts).toHaveLength(5);
    expect(parts.join('')).toBe(`Plans\n\n${text}`);
    expect(composeParts([`${text}x`], 'Plans').at(-1)).toContain(REST);
  });

  it('sends a short reply as it is, without the outer blank lines', () => {
    expect(composeParts(['\n Hello \n'])).toEqual(['Hello']);
  });

  it('sends nothing without visible text', () => {
    expect(composeParts([])).toEqual([]);
    expect(composeParts(['', ' \n '])).toEqual([]);
  });

  it('sends each reply in its own message, in order', () => {
    expect(composeParts(['First', '', 'Second'])).toEqual(['First', 'Second']);
  });

  it('names the Chat one time, before the first reply', () => {
    expect(composeParts(['First', 'Second'], 'Plans')).toEqual([
      'Plans\n\nFirst',
      'Second',
    ]);
  });

  it.each(['P', '😀'.repeat(300)])(
    'moves no cut for the title %j and keeps the limit',
    (title) => {
      const text = 'x'.repeat(9000);
      const parts = composeParts([text], title);
      const plain = composeParts([text], 'Plans');

      expect(parts.slice(1)).toEqual(plain.slice(1));
      expect(parts[0]?.endsWith(`\n\n${plain[0]?.slice(7)}`)).toBe(true);
      expect(parts[0]?.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
      expect(parts[0]?.startsWith(title.slice(0, 400))).toBe(true);
    },
  );

  it('divides a reply of 6,000 characters in two', () => {
    const text = line.repeat(6).trim();
    const parts = composeParts([text]);

    expect(parts).toHaveLength(2);
    expect(parts.join('')).toBe(text);
  });

  it('leaves out the earliest replies first', () => {
    const long = line.repeat(16).trim();
    const parts = composeParts(['Oldest', 'Middle', long], 'Plans');

    expect(parts).toHaveLength(MAX_PARTS);
    expect(parts[0]).toBe('Plans\n\nMiddle');
    expect(parts.slice(1).join('')).toBe(long);
  });

  it('cuts the final reply last and says where the rest is', () => {
    const parts = composeParts(['Oldest', line.repeat(40)]);

    expect(parts).toHaveLength(MAX_PARTS);
    expect(parts[0]?.startsWith('x')).toBe(true);
    expect(parts.at(-1)?.endsWith(`x${REST}`)).toBe(true);

    for (const part of parts)
      expect(part.length).toBeLessThanOrEqual(MESSAGE_LIMIT);
  });

  it('keeps a final reply that fills the last message', () => {
    const text = 'x'.repeat(MESSAGE_LIMIT * MAX_PARTS);

    expect(composeParts([text]).join('')).toBe(text);

    const last = composeParts([`${text}x`]).at(-1) ?? '';
    expect(last.endsWith(`x${REST}`)).toBe(true);
    expect(last).toHaveLength(MESSAGE_LIMIT);
  });

  it('sends no message that is blank', () => {
    const text = `${'x'.repeat(MESSAGE_LIMIT)}${'\n'.repeat(MESSAGE_LIMIT)}end`;

    expect(composeParts([text])).toEqual(['x'.repeat(MESSAGE_LIMIT), 'end']);
  });
});

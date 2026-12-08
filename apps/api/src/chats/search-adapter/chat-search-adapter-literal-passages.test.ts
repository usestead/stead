import { GREP_LIMITS, compileGrepPatterns } from '@workspace/native-file-tools';
import { describe, expect, it, vi } from 'vitest';
import type { CanonicalSearchMessage } from '../../search/chat';
import { candidatePassages } from './chat-search-adapter-literal-passages';

const compiled = compileGrepPatterns({
  patterns: ['needle'],
  literal: true,
  ignoreCase: false,
});

if (!compiled.ok) throw new Error('test pattern must compile');

function message(
  messageSeq: number,
  visibleText: string,
): CanonicalSearchMessage {
  return {
    messageSeq,
    role: 'user',
    timestamp: new Date('2026-09-15T12:00:00Z'),
    visibleText,
    sourceStart: 0,
    sourceEndExclusive: visibleText.length,
  };
}

const item = {
  locator: 'chat://00000000-0000-4000-8000-000000000001',
  kind: 'chat' as const,
};

describe('Chat literal passage collection', () => {
  it('marks the twentieth passage truncated when the next message has another hit', () => {
    const firstLines = Array.from({ length: 84 }, (_, index) =>
      index % 4 === 1 ? 'needle' : `line ${index}`,
    );

    const firstText = firstLines.join('\n');

    const result = candidatePassages({
      messages: [message(1, firstText), message(2, 'needle')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toHaveLength(20);
    expect(result.bytesRead).toBe(firstText.length);
    expect(result.passages.at(-1)).toMatchObject({
      locator: `${item.locator}/1:L77-79`,
      content: 'line 76\nneedle\nline 78',
      matches: [78],
      truncated: true,
    });
  });
  it('does not mark exactly twenty matching windows as truncated', () => {
    const lines = Array.from({ length: 80 }, (_, index) =>
      index % 4 === 1 ? 'needle' : `line ${index}`,
    );

    const result = candidatePassages({
      messages: [message(1, lines.join('\n'))],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toHaveLength(20);
    expect(result.passages.at(-1)).not.toHaveProperty('truncated');
  });

  it('keeps already acquired passages and stops before exceeding its byte budget', () => {
    const result = candidatePassages({
      messages: [message(1, 'needle'), message(2, 'needle')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: 6,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toHaveLength(1);
    expect(result.bytesRead).toBe(6);
    expect(result.reason).toBe('byte_bound');
  });
  it('keeps acquired passages when the deadline expires between messages', () => {
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValueOnce(100).mockReturnValueOnce(101);

    try {
      const result = candidatePassages({
        messages: [message(1, 'needle'), message(2, 'needle')],
        range: undefined,
        patterns: compiled.compiled,
        item,
        maxBytes: Number.POSITIVE_INFINITY,
        deadlineAt: 101,
      });

      expect(result.passages).toHaveLength(1);
      expect(result.reason).toBe('deadline');
    } finally {
      now.mockRestore();
    }
  });
  it('includes one context line around hits and reports one-based matching lines', () => {
    const result = candidatePassages({
      messages: [message(7, 'opening\nneedle here\nclosing\nother')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toEqual([
      expect.objectContaining({
        locator: `${item.locator}/7:L1-3`,
        content: 'opening\nneedle here\nclosing',
        matches: [2],
        header: { role: 'user', timestamp: '2026-09-15T12:00:00.000Z' },
      }),
    ]);
  });
  it('bounds a long matching line while preserving its source line locator', () => {
    const text = `needle${'x'.repeat(GREP_LIMITS.lineCodeUnits + 100)}`;

    const result = candidatePassages({
      messages: [message(7, text)],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toEqual([
      expect.objectContaining({
        locator: `${item.locator}/7:L1-1`,
        content: `${text.slice(0, GREP_LIMITS.lineCodeUnits)}…`,
        matches: [1],
      }),
    ]);
  });

  it('keeps separated hit windows separate and merges touching windows', () => {
    const result = candidatePassages({
      messages: [message(1, 'needle\nb\nc\nd\nneedle\nf\ng\nh\ni\nneedle')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(
      result.passages.map(({ content, matches }) => ({ content, matches })),
    ).toEqual([
      { content: 'needle\nb', matches: [1] },
      { content: 'd\nneedle\nf', matches: [5] },
      { content: 'i\nneedle', matches: [10] },
    ]);
  });
  it('merges adjacent context windows without dropping either match', () => {
    const result = candidatePassages({
      messages: [message(1, 'needle\nmiddle\nsafe\nneedle')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toMatchObject([
      {
        content: 'needle\nmiddle\nsafe\nneedle',
        matches: [1, 4],
        locator: `${item.locator}/1:L1-4`,
      },
    ]);
  });
  it('extends overlapping context windows through the later match', () => {
    const result = candidatePassages({
      messages: [message(1, 'needle\nmiddle\nneedle')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toMatchObject([
      {
        content: 'needle\nmiddle\nneedle',
        matches: [1, 3],
        locator: `${item.locator}/1:L1-3`,
      },
    ]);
  });

  it('applies inclusive after and exclusive before bounds', () => {
    const after = new Date('2026-09-15T12:00:00Z');
    const before = new Date('2026-09-15T12:00:00.001Z');

    const result = candidatePassages({
      messages: [
        message(1, 'needle'),
        { ...message(2, 'needle'), timestamp: new Date(after.getTime() - 1) },
        { ...message(3, 'needle'), timestamp: before },
      ],
      range: { after, before, constraint: 'required' },
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      `${item.locator}/1:L1-1`,
    ]);
    expect(result.bytesRead).toBe(18);
  });
  it('accepts a lower bound without an upper bound', () => {
    const result = candidatePassages({
      messages: [
        {
          ...message(1, 'needle'),
          timestamp: new Date('2026-09-15T11:59:59Z'),
        },
        {
          ...message(2, 'needle'),
          timestamp: new Date('2026-09-15T12:00:00Z'),
        },
      ],
      range: {
        after: new Date('2026-09-15T12:00:00Z'),
        constraint: 'required',
      },
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      `${item.locator}/2:L1-1`,
    ]);
  });
  it('counts UTF-8 bytes and preserves no-match input in the byte budget', () => {
    const result = candidatePassages({
      messages: [message(1, 'éé'), message(2, 'needle')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: 4,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result).toMatchObject({
      passages: [],
      bytesRead: 4,
      reason: 'byte_bound',
    });
  });
  it('returns a byte-bound reason when the first message exceeds the budget', () => {
    expect(
      candidatePassages({
        messages: [message(1, 'needle')],
        range: undefined,
        patterns: compiled.compiled,
        item,
        maxBytes: 5,
        deadlineAt: Date.now() + 10_000,
      }),
    ).toEqual({ passages: [], bytesRead: 0, reason: 'byte_bound' });
  });
  it('returns no reason when all messages fit and no hits are found', () => {
    expect(
      candidatePassages({
        messages: [message(1, 'nothing here')],
        range: undefined,
        patterns: compiled.compiled,
        item,
        maxBytes: 100,
        deadlineAt: Date.now() + 10_000,
      }),
    ).toStrictEqual({ passages: [], bytesRead: 12 });
  });
  it('marks a message passage truncated when it exceeds the remaining passage limit', () => {
    const lines = Array.from({ length: 84 }, (_, index) =>
      index % 4 === 0 ? 'needle' : `line ${index}`,
    );

    const result = candidatePassages({
      messages: [message(1, lines.join('\n'))],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toHaveLength(20);
    expect(result.passages.at(-1)).toMatchObject({
      locator: `${item.locator}/1:L76-78`,
      content: 'line 75\nneedle\nline 77',
      matches: [77],
      truncated: true,
    });
  });
  it('returns an empty result without truncation when there are no matching windows', () => {
    const result = candidatePassages({
      messages: [message(1, 'just text')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toEqual([]);
    expect(result.reason).toBeUndefined();
  });
  it('stops at an already-expired deadline without reading any bytes', () => {
    const result = candidatePassages({
      messages: [message(1, 'needle')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() - 1,
    });

    expect(result).toEqual({ passages: [], bytesRead: 0, reason: 'deadline' });
  });
});

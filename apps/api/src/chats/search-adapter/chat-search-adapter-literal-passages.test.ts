import { compileGrepPatterns } from '@workspace/native-file-tools';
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
    const firstLines = Array.from({ length: 80 }, (_, index) =>
      index % 4 === 1 ? 'needle' : `line ${index}`,
    );

    const result = candidatePassages({
      messages: [message(1, firstLines.join('\n')), message(2, 'needle')],
      range: undefined,
      patterns: compiled.compiled,
      item,
      maxBytes: Number.POSITIVE_INFINITY,
      deadlineAt: Date.now() + 10_000,
    });

    expect(result.passages).toHaveLength(20);
    expect(result.passages.at(-1)).toMatchObject({ truncated: true });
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
});

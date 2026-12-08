import {
  GREP_LIMITS,
  type CompiledGrepPatterns,
  type GrepPassage,
} from '@workspace/native-file-tools';

import type { CanonicalSearchMessage } from '../../search/chat';
import type { TimeRange } from '../messages/chats-search-scope';

export const MAX_PASSAGES_PER_CHAT = 20;

type ChatCorpusItem = {
  readonly locator: string;
  readonly kind: 'chat';
  readonly title?: string;
};

type PassageBatch = {
  passages: Array<GrepPassage>;
  bytesRead: number;
  reason?: 'byte_bound' | 'deadline';
};

type LiteralPassageRequest = {
  readonly messages: ReadonlyArray<CanonicalSearchMessage>;
  readonly range?: TimeRange;
  readonly patterns: CompiledGrepPatterns;
  readonly item: ChatCorpusItem;
  readonly maxBytes: number;
  readonly deadlineAt: number;
};

type MessagePassageBatch = {
  passages: Array<GrepPassage>;
  truncated: boolean;
};

export function candidatePassages({
  messages,
  range,
  patterns,
  item,
  maxBytes,
  deadlineAt,
}: LiteralPassageRequest): PassageBatch {
  const passages: Array<GrepPassage> = [];
  let bytesRead = 0;
  let reason: 'byte_bound' | 'deadline' | undefined;

  for (const message of messages) {
    if (Date.now() >= deadlineAt) {
      reason = 'deadline';
      break;
    }

    const messageBytes = Buffer.byteLength(message.visibleText, 'utf8');

    if (bytesRead + messageBytes > maxBytes) {
      reason = 'byte_bound';
      break;
    }

    bytesRead += messageBytes;

    if (!isInRange(message.timestamp, range)) continue;

    const result = messagePassages(
      message,
      patterns,
      item,
      MAX_PASSAGES_PER_CHAT - passages.length,
    );

    if (result.truncated && result.passages.length === 0) {
      const last = passages.at(-1);

      if (last !== undefined)
        passages[passages.length - 1] = { ...last, truncated: true };
    } else {
      passages.push(...result.passages);
    }

    if (result.truncated) break;
  }

  return { passages, bytesRead, ...(reason !== undefined && { reason }) };
}

function messagePassages(
  message: CanonicalSearchMessage,
  patterns: CompiledGrepPatterns,
  item: ChatCorpusItem,
  limit: number,
): MessagePassageBatch {
  const lines = message.visibleText.split('\n');

  const hits = lines.flatMap((line, index) =>
    patterns.matches(line) ? [index] : [],
  );

  const windows = lineRanges(lines, hits);

  const selected = windows.slice(0, limit).map((window): GrepPassage => ({
    locator: `${item.locator}/${message.messageSeq}:L${window.start + 1}-${window.end}`,
    content: lines.slice(window.start, window.end).map(clipLongLine).join('\n'),
    matches: hits
      .filter((line) => line >= window.start && line < window.end)
      .map((line) => line + 1),
    item,
    header: {
      role: message.role,
      timestamp: message.timestamp.toISOString(),
    },
  }));

  const truncated = windows.length > limit;

  if (truncated && selected.length > 0) {
    const last = selected.at(-1)!;
    selected[selected.length - 1] = { ...last, truncated: true };
  }

  return { passages: selected, truncated };
}

function clipLongLine(line: string): string {
  return line.length > GREP_LIMITS.lineCodeUnits
    ? `${line.slice(0, GREP_LIMITS.lineCodeUnits)}…`
    : line;
}

function isInRange(timestamp: Date, range: TimeRange | undefined): boolean {
  return (
    (range?.after === undefined || timestamp >= range.after) &&
    (range?.before === undefined || timestamp < range.before)
  );
}

function lineRanges(
  lines: ReadonlyArray<string>,
  matches: ReadonlyArray<number>,
) {
  const windows = matches
    .map((line) => ({
      start: Math.max(0, line - 1),
      end: Math.min(lines.length, line + 2),
    }))
    .sort((left, right) => left.start - right.start);

  const merged: Array<{ start: number; end: number }> = [];

  for (const window of windows) {
    const previous = merged.at(-1);

    if (previous !== undefined && window.start <= previous.end) {
      previous.end = Math.max(previous.end, window.end);
    } else {
      merged.push({ ...window });
    }
  }

  return merged;
}

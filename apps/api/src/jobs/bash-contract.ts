import {
  PROTECTED_VALUE_REDACTION_MARKER,
  codePointSafeCutIndex,
  neutralizeReservedDelimiters,
  protectedValueIntervals,
  type ProtectedValueInterval,
} from '@workspace/runtime-safety';

export type BashExecutorContext = {
  readonly workingDirectory: string;
  readonly secretBoundary: boolean;
  readonly processIsolation: boolean;
  readonly outputBound?: number;
  readonly outputBoundBytes?: number;
  readonly inputBound: number;
  readonly durationMs: number;
  readonly maxProcesses: number;
};

export type StreamFlags = {
  readonly stdout: boolean;
  readonly stderr: boolean;
};

export type BashKnownResult = {
  readonly status: 'success' | 'error';
  readonly exitCode: number;
  readonly stdout: string;
  readonly signal?: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly truncatedStreams?: StreamFlags;
  readonly wallTimeMs?: number;
};

export type BashTimedOutResult = {
  readonly status: 'error';
  readonly type: 'timed_out';
  readonly durationMs: number;
  readonly wallTimeMs?: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly truncatedStreams?: StreamFlags;
};

export type BashUnknownResult = {
  readonly status: 'error';
  readonly type: 'outcome_unknown';
  readonly attemptId: string;
  readonly message: string;
};

export type BashUnavailableResult = {
  readonly status: 'error';
  readonly type: 'unavailable' | 'boundary_missing' | 'cancelled';
  readonly message: string;
};

export type BashResult =
  | BashKnownResult
  | BashTimedOutResult
  | BashUnknownResult
  | BashUnavailableResult;

export type BashBackgroundedResult = {
  readonly status: 'success';
  readonly backgrounded: true;
  readonly job: string;
  readonly cause: 'async' | 'time' | 'message';
  readonly wallTimeMs: number;
};

export type BashToolResult = BashResult | BashBackgroundedResult;

export type ManagedOutput = {
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly truncatedStreams: StreamFlags;
};

export type StreamBound = {
  readonly kind: 'code-units' | 'bytes';
  readonly limit: number;
};

export function streamOutputBound(context: BashExecutorContext): StreamBound {
  return context.outputBoundBytes === undefined
    ? { kind: 'code-units', limit: context.outputBound ?? 0 }
    : { kind: 'bytes', limit: context.outputBoundBytes };
}

function cutLength(text: string, bound: StreamBound): number {
  if (bound.kind === 'code-units')
    return codePointSafeCutIndex(text, Math.min(text.length, bound.limit));
  let bytes = 0;
  let index = 0;

  while (index < text.length) {
    const code = text.codePointAt(index) ?? 0;
    bytes += code <= 0x7f ? 1 : code <= 0x7_ff ? 2 : code <= 0xff_ff ? 3 : 4;

    if (bytes > bound.limit) break;
    index += code > 0xff_ff ? 2 : 1;
  }

  return index;
}

export type BashCommandInput = {
  readonly command: string;
  readonly args?: ReadonlyArray<string>;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
};

export function measureManagedInput(input: BashCommandInput): number {
  let size = Buffer.byteLength(input.command, 'utf8');

  for (const arg of input.args ?? [])
    size += Buffer.byteLength(arg, 'utf8') + 1;

  if (input.cwd !== undefined) size += Buffer.byteLength(input.cwd, 'utf8') + 1;

  for (const [key, value] of Object.entries(input.env ?? {})) {
    size +=
      Buffer.byteLength(key, 'utf8') + Buffer.byteLength(value, 'utf8') + 2;
  }

  return size;
}

export function unusableWorkingDirectory(
  literal: string,
): BashUnavailableResult {
  return {
    status: 'error',
    type: 'unavailable',
    message: `Working directory argument ${JSON.stringify(literal)} is not usable. The command did not run; the argument was taken literally with no ~ or variable expansion. List its parent or create the directory.`,
  };
}

const BASE_ENVIRONMENT_NAMES = [
  'PATH',
  'LANG',
  'HOME',
  'TMPDIR',
  'USER',
  'LOGNAME',
  'TERM',
] as const;

/** The refusal of a call whose `env` names a managed base variable. */
export function managedEnvironmentRefusal(
  additions: Readonly<Record<string, string>> | undefined,
): BashUnavailableResult | undefined {
  const collision = Object.keys(additions ?? {}).find((key) =>
    BASE_ENVIRONMENT_NAMES.some((name) => name === key),
  );

  return collision === undefined
    ? undefined
    : {
        status: 'error',
        type: 'unavailable',
        message: `Environment variable ${collision} cannot replace a managed base variable.`,
      };
}

export type StreamCapture = {
  readonly endedByStead: boolean;
  readonly gapAt?: number;
};

export type ResultCaptures = {
  readonly stdout?: StreamCapture;
  readonly stderr?: StreamCapture;
};

type Redaction = {
  readonly values: ReadonlyArray<string>;
  readonly longest: number;
};

type KeptCapture = {
  readonly text: string;
  readonly intervals: ReadonlyArray<ProtectedValueInterval>;
  readonly dropped: boolean;
};

const MARKER = PROTECTED_VALUE_REDACTION_MARKER;

export type BashOutputExcerpt = {
  readonly text: string;
  readonly reportedThrough: number;
  readonly omitted: boolean;
  readonly unavailable: boolean;
};

const MONITOR_EXCERPT_UNITS = 2000;

/** A value that overlaps the requested range can start this far before it. */
export function protectedLookbehind(
  credentials: ReadonlyArray<string>,
): number {
  return credentials.reduce(
    (longest, value) => Math.max(longest, Buffer.byteLength(value) - 1),
    0,
  );
}

/**
 * Project an observed byte range from contiguous capture. For a late window,
 * `start` leaves enough left context for decoding and protected-value matching.
 */
export function bashOutputExcerpt(
  bytes: Buffer | undefined,
  range: { readonly start: number; readonly end: number },
  credentials: ReadonlyArray<string>,
  window = { offset: 0, start: range.start },
): BashOutputExcerpt {
  const size = range.end - window.offset;

  if (bytes === undefined || bytes.length < size)
    return unavailableExcerpt(range.end);

  let first = Math.max(
    0,
    window.start - window.offset - protectedLookbehind(credentials),
  );

  // Extend only to the lead byte of a character cut by the left edge.
  while (first > 0 && first < size && (bytes.readUInt8(first) & 0xc0) === 0x80)
    first--;

  const base = window.offset + first;
  const capture = bytes.subarray(first, size);
  const decoded = completeUtf8Prefix(capture);

  if (decoded === undefined) return unavailableExcerpt(range.end);

  const kept = keptCapture(
    decoded,
    { endedByStead: true },
    createRedaction(credentials),
  );

  // A protected prefix can start at any character (including before `start`).
  // If it is unresolved, do not advance the reporting position across it.
  const safeUnits = codePointSafeCutIndex(decoded, kept.text.length);
  const safe = { ...kept, text: kept.text.slice(0, safeUnits) };
  const through = Buffer.byteLength(safe.text);
  const aligned = nextUtf8Boundary(capture, window.start - base, through);
  const firstUnit = capture.subarray(0, aligned).toString('utf8').length;
  const clean = neutralizeReservedDelimiters(renderExcerpt(safe, firstUnit));
  const clip = Math.max(0, clean.length - MONITOR_EXCERPT_UNITS);
  const cut = codePointSafeCutIndex(clean, clip);

  return {
    text: clean.slice(cut === clip ? cut : cut + 2),
    reportedThrough: Math.max(range.start, base + through),
    omitted:
      clip > 0 || base + aligned > range.start || base + through < range.end,
    unavailable: false,
  };
}

function unavailableExcerpt(end: number): BashOutputExcerpt {
  return { text: '', reportedThrough: end, omitted: true, unavailable: true };
}

function completeUtf8Prefix(prefix: Buffer): string | undefined {
  try {
    // Streaming decoding retains at most an incomplete final character.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      prefix,
      { stream: true },
    );
  } catch {
    // Replacement characters lose the original byte coordinates.
    return undefined;
  }
}

function nextUtf8Boundary(capture: Buffer, start: number, end: number): number {
  let offset = Math.min(start, end);

  while (offset < end && (capture.readUInt8(offset) & 0xc0) === 0x80)
    offset += 1;

  return offset;
}

function renderExcerpt(capture: KeptCapture, start: number): string {
  const output: Array<string> = [];
  let cursor = start;

  for (const { start: secretStart, end } of capture.intervals) {
    if (secretStart >= capture.text.length) break;

    if (end <= start) continue;

    output.push(
      capture.text.slice(cursor, Math.max(cursor, secretStart)),
      MARKER,
    );
    cursor = end;
  }

  output.push(capture.text.slice(cursor));

  return output.join('');
}

export function sanitizeKnownResult<
  T extends BashKnownResult | BashTimedOutResult,
>(
  result: T,
  context: BashExecutorContext,
  protectedValues: ReadonlyArray<string> = [],
  captures: ResultCaptures = {},
): T {
  return sanitizeKnownResultAtBound(
    result,
    streamOutputBound(context),
    protectedValues,
    captures,
  );
}

export function sanitizeKnownResultAtBound<
  T extends BashKnownResult | BashTimedOutResult,
>(
  result: T,
  bound: StreamBound,
  protectedValues: ReadonlyArray<string> = [],
  captures: ResultCaptures = {},
): T {
  const redaction = createRedaction(protectedValues);

  const stdout = sanitizeStream(
    result.stdout,
    bound,
    redaction,
    captures.stdout,
  );

  const stderr = sanitizeStream(
    result.stderr,
    bound,
    redaction,
    captures.stderr,
  );

  const streams = result.truncatedStreams;

  return {
    ...result,
    stdout: stdout.text,
    stderr: stderr.text,
    truncated: result.truncated || stdout.truncated || stderr.truncated,
    ...(streams !== undefined && {
      truncatedStreams: {
        stdout: streams.stdout || stdout.truncated,
        stderr: streams.stderr || stderr.truncated,
      },
    }),
  };
}

function createRedaction(values: ReadonlyArray<string>): Redaction {
  return {
    values,
    longest: values.reduce(
      (longest, value) => Math.max(longest, value.length),
      0,
    ),
  };
}

function sanitizeStream(
  value: string,
  bound: StreamBound,
  redaction: Redaction,
  capture: StreamCapture | undefined,
) {
  const kept = keptCapture(value, capture, redaction);
  const end = cutLength(kept.text, bound);
  const output: Array<string> = [];
  let cursor = 0;

  for (const interval of kept.intervals) {
    if (interval.start >= end) break;
    const clippedEnd = Math.min(interval.end, end);
    output.push(kept.text.slice(cursor, interval.start));

    if (clippedEnd - interval.start >= MARKER.length) output.push(MARKER);
    cursor = clippedEnd;
  }

  output.push(kept.text.slice(cursor, end));

  return {
    text: output.join(''),
    truncated: kept.dropped || end < kept.text.length,
  };
}

function keptCapture(
  value: string,
  capture: StreamCapture | undefined,
  redaction: Redaction,
): KeptCapture {
  if (capture?.gapAt !== undefined)
    return gapCapture(value, capture.gapAt, redaction);

  const drop =
    capture?.endedByStead === true
      ? trailingMemberPrefixLength(value, redaction)
      : 0;

  const end = value.length - drop;
  const intervals: Array<ProtectedValueInterval> = [];

  for (const interval of protectedValueIntervals(value, redaction.values)) {
    if (interval.start >= end) break;
    intervals.push({ start: interval.start, end: Math.min(interval.end, end) });
  }

  return { text: value.slice(0, end), intervals, dropped: drop > 0 };
}

function gapCapture(
  value: string,
  gap: number,
  redaction: Redaction,
): KeptCapture {
  const boundedGap = Math.max(0, Math.min(gap, value.length));
  const head = value.slice(0, boundedGap);
  const tail = value.slice(boundedGap);
  const headDrop = trailingMemberPrefixLength(head, redaction);
  const tailDrop = leadingMemberSuffixLength(tail, redaction);
  const headText = head.slice(0, head.length - headDrop);
  const tailText = tail.slice(tailDrop);
  const intervals: Array<ProtectedValueInterval> = [];

  for (const interval of protectedValueIntervals(head, redaction.values)) {
    if (interval.start >= headText.length) break;
    intervals.push({
      start: interval.start,
      end: Math.min(interval.end, headText.length),
    });
  }

  for (const interval of protectedValueIntervals(tail, redaction.values)) {
    if (interval.end > tailDrop)
      intervals.push({
        start: headText.length + Math.max(0, interval.start - tailDrop),
        end: headText.length + interval.end - tailDrop,
      });
  }

  return { text: headText + tailText, intervals, dropped: true };
}

function trailingMemberPrefixLength(
  value: string,
  redaction: Redaction,
): number {
  for (
    let length = Math.min(redaction.longest - 1, value.length);
    length > 0;
    length -= 1
  ) {
    const suffix = value.slice(value.length - length);

    if (
      redaction.values.some(
        (member) => member.length > suffix.length && member.startsWith(suffix),
      )
    )
      return length;
  }

  return 0;
}

function leadingMemberSuffixLength(
  value: string,
  redaction: Redaction,
): number {
  for (
    let length = Math.min(redaction.longest - 1, value.length);
    length > 0;
    length -= 1
  ) {
    const prefix = value.slice(0, length);

    if (
      redaction.values.some(
        (member) => member.length > prefix.length && member.endsWith(prefix),
      )
    )
      return length;
  }

  return 0;
}

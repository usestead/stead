import {
  compileGrepPatterns,
  parsePathScheme,
  splitSourceLines,
  splitSelectorSuffix,
  GREP_LIMITS,
  type CompiledGrepPatterns,
  type GrepPassage,
} from '@workspace/native-file-tools';

import type {
  SearchAdapter,
  SearchAdapterCall,
  SearchProducerResult,
} from '../../sdk';
import {
  parseArtifactLocatorText,
  formatArtifactLocator,
} from '../artifact-locator';
import { artifactLinePieceCount, artifactLinePieces } from './lines';
import {
  ArtifactsRepository,
  type ArtifactPartSummary,
  type StoredPart,
} from './artifacts-repository';
import { withheldFindingLines } from './findings';

const MAX_PASSAGES_PER_PART = 20;

type ArtifactScope =
  | { readonly kind: 'all' }
  | {
      readonly kind: 'artifact';
      readonly toolName: string;
      readonly seq: number;
      readonly part: string | undefined;
    };

type SourceLine = {
  readonly firstLine: number;
  readonly pieces: ReadonlyArray<string>;
  readonly withheld: boolean;
  readonly matched: boolean;
};

type ScannedArtifactLines = {
  readonly lines: ReadonlyArray<SourceLine>;
  readonly stopped: boolean;
};

type PartPassages = {
  readonly passages: ReadonlyArray<GrepPassage>;
  readonly stopped: boolean;
};

type PassageRange = { readonly start: number; readonly end: number };

type ScanArtifactLinesArgs = {
  readonly sourceLines: ReadonlyArray<string>;
  readonly pieces: ReadonlyArray<string>;
  readonly withheld: ReadonlySet<number>;
  readonly patterns: CompiledGrepPatterns;
  readonly deadlineAt: number;
};

function parseScope(scope: string): ArtifactScope | undefined {
  const scheme = parsePathScheme(scope);

  if (scheme?.scheme !== 'artifact') return undefined;

  const { path, selector } = splitSelectorSuffix(scope);

  if (selector !== undefined) return undefined;

  if (scheme.rest === '') return { kind: 'all' };

  const locator = parseArtifactLocatorText(path);

  return locator === undefined ? undefined : { kind: 'artifact', ...locator };
}

function invalidPath() {
  return {
    status: 'error' as const,
    type: 'invalid_path' as const,
    message:
      'An artifact search scope must be artifact://, artifact://<tool>-<n>, or artifact://<tool>-<n>/<part> without a selector.',
  };
}

export const ARTIFACT_SEARCH_ADAPTER = {
  scheme: 'artifact',
  source: 'producer',
  modes: ['regex', 'literal'],
  refuse(scope) {
    return parseScope(scope) === undefined ? invalidPath() : undefined;
  },
  project(scope) {
    return {
      submitted: scope,
      prefix: scope.replace(/^artifact:/i, 'artifact:'),
    };
  },
  async produce(
    mode: 'regex' | 'literal',
    call: SearchAdapterCall,
  ): Promise<SearchProducerResult> {
    const parsed = parseScope(call.scope);

    if (parsed === undefined || call.context.userId.trim() === '')
      return { outcome: 'unavailable', reason: 'not_found', passages: [] };

    const compiled = compileGrepPatterns({
      patterns: call.args.patterns,
      literal: mode === 'literal',
      ignoreCase: call.args.ignoreCase,
    });

    if (!compiled.ok)
      return {
        outcome: 'unavailable',
        reason: 'invalid_pattern',
        passages: [],
      };

    return call.context.ownerDb.run((db) =>
      searchArtifacts(
        parsed,
        call,
        compiled.compiled,
        new ArtifactsRepository(db),
      ),
    );
  },
} satisfies SearchAdapter;

async function searchArtifacts(
  scope: ArtifactScope,
  call: SearchAdapterCall,
  patterns: CompiledGrepPatterns,
  repository: ArtifactsRepository,
): Promise<SearchProducerResult> {
  if (Date.now() >= call.deadlineAt)
    return {
      outcome: 'stopped',
      reason: 'deadline',
      passages: [],
      bytesRead: 0,
    };

  const targets = await artifactTargets(scope, call, repository);

  if (targets === undefined)
    return { outcome: 'unavailable', reason: 'not_found', passages: [] };

  return collectArtifactTargets(targets, call, patterns, repository);
}

async function collectArtifactTargets(
  targets: ReadonlyArray<ArtifactTarget>,
  call: SearchAdapterCall,
  patterns: CompiledGrepPatterns,
  repository: ArtifactsRepository,
): Promise<SearchProducerResult> {
  const passages: Array<GrepPassage> = [];
  let bytesRead = 0;

  if (Date.now() >= call.deadlineAt)
    return { outcome: 'stopped', reason: 'deadline', passages, bytesRead };

  for (const target of targets) {
    if (Date.now() >= call.deadlineAt)
      return { outcome: 'stopped', reason: 'deadline', passages, bytesRead };

    if (call.budget.bytes !== null && bytesRead >= call.budget.bytes)
      return { outcome: 'stopped', reason: 'byte_bound', passages, bytesRead };

    if (
      call.budget.bytes !== null &&
      target.summary.byteSize > call.budget.bytes - bytesRead
    )
      return { outcome: 'stopped', reason: 'byte_bound', passages, bytesRead };

    call.context.abortSignal?.throwIfAborted();

    const part = await repository.readPart(
      call.context.chatId,
      target.toolName,
      target.seq,
      target.summary.name,
    );

    if (part === undefined) continue;

    bytesRead += target.summary.byteSize;

    if (Date.now() >= call.deadlineAt)
      return { outcome: 'stopped', reason: 'deadline', passages, bytesRead };

    const scanned = partPassages(target, part, call, patterns);
    passages.push(...scanned.passages);

    if (scanned.stopped)
      return { outcome: 'stopped', reason: 'deadline', passages, bytesRead };
  }

  return { outcome: 'complete', passages, bytesRead };
}

type ArtifactTarget = {
  readonly toolName: string;
  readonly seq: number;
  readonly summary: ArtifactPartSummary;
};

async function artifactTargets(
  scope: ArtifactScope,
  call: SearchAdapterCall,
  repository: ArtifactsRepository,
): Promise<ReadonlyArray<ArtifactTarget> | undefined> {
  return scope.kind === 'all'
    ? allArtifactTargets(call, repository)
    : namedArtifactTargets(scope, call, repository);
}

async function allArtifactTargets(
  call: SearchAdapterCall,
  repository: ArtifactsRepository,
): Promise<ReadonlyArray<ArtifactTarget> | undefined> {
  const artifacts = await repository.listChat(call.context.chatId);
  const targets: Array<ArtifactTarget> = [];

  if (Date.now() >= call.deadlineAt) return targets;

  for (const artifact of artifacts) {
    if (Date.now() >= call.deadlineAt) break;

    const found = await repository.findParts(
      call.context.chatId,
      artifact.toolName,
      artifact.seq,
    );

    if (Date.now() >= call.deadlineAt) break;

    if (found === undefined) continue;

    for (const summary of found.parts) {
      if (Date.now() >= call.deadlineAt) return targets;

      if (
        readAdmitsArtifact(call, artifact.toolName, artifact.seq, summary.name)
      )
        targets.push({
          toolName: artifact.toolName,
          seq: artifact.seq,
          summary,
        });
    }
  }

  return targets;
}

async function namedArtifactTargets(
  scope: Extract<ArtifactScope, { readonly kind: 'artifact' }>,
  call: SearchAdapterCall,
  repository: ArtifactsRepository,
): Promise<ReadonlyArray<ArtifactTarget> | undefined> {
  const found = await repository.findParts(
    call.context.chatId,
    scope.toolName,
    scope.seq,
  );

  if (Date.now() >= call.deadlineAt) return [];

  if (found === undefined) return undefined;

  const targets: Array<ArtifactTarget> = [];

  for (const summary of found.parts) {
    if (Date.now() >= call.deadlineAt) return targets;

    if (scope.part !== undefined && summary.name !== scope.part) continue;

    if (readAdmitsArtifact(call, scope.toolName, scope.seq, summary.name))
      targets.push({
        toolName: scope.toolName,
        seq: scope.seq,
        summary,
      });
  }

  if (targets.length === 0) return undefined;

  return targets;
}

function partPassages(
  target: ArtifactTarget,
  part: StoredPart,
  call: SearchAdapterCall,
  patterns: CompiledGrepPatterns,
): PartPassages {
  const source = part.content.toString('utf8');

  const scanned = scanArtifactLines({
    sourceLines: splitSourceLines(source),
    pieces: artifactLinePieces(source),
    withheld: withheldFindingLines(call.context, part, part.lineCount),
    patterns,
    deadlineAt: call.deadlineAt,
  });

  return {
    passages: passagesForLines(
      target.toolName,
      target.seq,
      target.summary.name,
      scanned.lines,
    ),
    stopped: scanned.stopped,
  };
}

function scanArtifactLines({
  sourceLines,
  pieces,
  withheld,
  patterns,
  deadlineAt,
}: ScanArtifactLinesArgs): ScannedArtifactLines {
  const lines: Array<SourceLine> = [];
  let pieceIndex = 0;
  let artifactLine = 1;
  let stopped = false;

  for (const sourceLine of sourceLines) {
    const body = lineBody(sourceLine);
    const pieceCount = artifactLinePieceCount(body);

    const scanned = scanArtifactLine({
      body,
      pieces: pieces.slice(pieceIndex, pieceIndex + pieceCount),
      pieceCount,
      firstLine: artifactLine,
      withheld,
      patterns,
      deadlineAt,
    });

    if (scanned === undefined) {
      stopped = true;
      break;
    }

    lines.push(scanned);
    pieceIndex += pieceCount;
    artifactLine += pieceCount;
  }

  return { lines, stopped };
}

function scanArtifactLine({
  body,
  pieces,
  pieceCount,
  firstLine,
  withheld,
  patterns,
  deadlineAt,
}: {
  readonly body: string;
  readonly pieces: ReadonlyArray<string>;
  readonly pieceCount: number;
  readonly firstLine: number;
  readonly withheld: ReadonlySet<number>;
  readonly patterns: CompiledGrepPatterns;
  readonly deadlineAt: number;
}): SourceLine | undefined {
  if (Date.now() >= deadlineAt) return undefined;

  for (let index = 0; index < pieceCount; index += 1)
    if (withheld.has(firstLine + index))
      return { firstLine, pieces, withheld: true, matched: false };

  const matched = patterns.matches(body, () => Date.now() >= deadlineAt);

  return matched === 'stopped'
    ? undefined
    : { firstLine, pieces, withheld: false, matched };
}

function passagesForLines(
  toolName: string,
  seq: number,
  partName: string,
  lines: ReadonlyArray<SourceLine>,
): ReadonlyArray<GrepPassage> {
  const ranges = passageRanges(lines);
  const locator = formatArtifactLocator(toolName, seq, partName || undefined);
  const item = { locator, kind: 'artifact' as const };
  const passages: Array<GrepPassage> = [];
  const count = Math.min(ranges.length, MAX_PASSAGES_PER_PART);

  for (let index = 0; index < count; index += 1) {
    const range = ranges[index];

    if (range === undefined) continue;

    passages.push(
      passageForRange({
        lines,
        range,
        locator,
        item,
        truncated:
          ranges.length > MAX_PASSAGES_PER_PART &&
          index === MAX_PASSAGES_PER_PART - 1,
      }),
    );
  }

  return passages;
}

function passageForRange({
  lines,
  range,
  locator,
  item,
  truncated,
}: {
  readonly lines: ReadonlyArray<SourceLine>;
  readonly range: PassageRange;
  readonly locator: string;
  readonly item: { readonly locator: string; readonly kind: 'artifact' };
  readonly truncated: boolean;
}): GrepPassage {
  const included = boundedPassageLines(lines, range);

  const matches = included
    .filter(({ matched }) => matched)
    .map(({ firstLine }) => firstLine);

  const startLine = included[0]?.firstLine ?? 1;
  const last = included.at(-1);

  const endLine =
    last === undefined ? startLine : last.firstLine + last.pieces.length - 1;

  const content = included
    .flatMap(({ firstLine, pieces }) =>
      pieces.map(
        (piece, index) => `${firstLine + index}: ${displayPiece(piece)}`,
      ),
    )
    .join('\n');

  return {
    locator: `${locator}:L${startLine}-${endLine}`,
    content,
    matches,
    item,
    ...(truncated && { truncated: true }),
  };
}

function boundedPassageLines(
  lines: ReadonlyArray<SourceLine>,
  range: PassageRange,
): ReadonlyArray<SourceLine> {
  const maxEndLine =
    (lines[range.start]?.firstLine ?? 1) + GREP_LIMITS.passageLines - 1;

  return lines.slice(range.start, range.end + 1).flatMap((line) => {
    if (line.firstLine > maxEndLine) return [];

    return [
      {
        ...line,
        pieces: line.pieces.slice(0, maxEndLine - line.firstLine + 1),
      },
    ];
  });
}

function passageRanges(lines: ReadonlyArray<SourceLine>): Array<PassageRange> {
  const ranges: Array<PassageRange> = [];
  let segmentStart = 0;

  while (segmentStart < lines.length) {
    while (segmentStart < lines.length && lines[segmentStart]?.withheld)
      segmentStart += 1;

    if (segmentStart >= lines.length) break;

    let segmentEnd = segmentStart;

    while (segmentEnd + 1 < lines.length && !lines[segmentEnd + 1]?.withheld)
      segmentEnd += 1;

    for (const window of matchedWindows(lines, segmentStart, segmentEnd))
      ranges.push(...partitionWindow(lines, window));
    segmentStart = segmentEnd + 1;
  }

  return ranges;
}

function matchedWindows(
  lines: ReadonlyArray<SourceLine>,
  segmentStart: number,
  segmentEnd: number,
): Array<PassageRange> {
  const windows: Array<PassageRange> = [];

  for (let index = segmentStart; index <= segmentEnd; index += 1) {
    if (!lines[index]?.matched) continue;

    const start = Math.max(segmentStart, index - 1);
    const end = Math.min(segmentEnd, index + 1);
    const previous = windows.at(-1);

    if (previous !== undefined && start <= previous.end + 1)
      windows[windows.length - 1] = {
        start: previous.start,
        end: Math.max(previous.end, end),
      };
    else windows.push({ start, end });
  }

  return windows;
}

function partitionWindow(
  lines: ReadonlyArray<SourceLine>,
  window: PassageRange,
): Array<PassageRange> {
  const ranges: Array<PassageRange> = [];
  let start = window.start;

  let firstMatch = window.start;

  while (firstMatch <= window.end && !lines[firstMatch]?.matched)
    firstMatch += 1;

  const firstMatchLine =
    lines[firstMatch]?.firstLine ?? Number.POSITIVE_INFINITY;

  const firstMatchEndLine =
    firstMatchLine + (lines[firstMatch]?.pieces.length ?? 1) - 1;

  if (
    firstMatch <= window.end &&
    firstMatchEndLine >
      (lines[start]?.firstLine ?? 1) + GREP_LIMITS.passageLines - 1
  )
    start = firstMatch;

  let lastMatch = -1;

  for (let index = start; index <= window.end; index += 1) {
    if (!lines[index]?.matched) continue;

    const startLine = lines[start]?.firstLine ?? 1;
    const matchLine = lines[index]?.firstLine ?? Number.POSITIVE_INFINITY;
    const matchEndLine = matchLine + (lines[index]?.pieces.length ?? 1) - 1;

    if (
      lastMatch >= 0 &&
      matchEndLine > startLine + GREP_LIMITS.passageLines - 1
    ) {
      ranges.push({ start, end: lastMatch });
      start = lastMatch + 1;
    }

    lastMatch = index;
  }

  if (lastMatch >= 0) ranges.push({ start, end: window.end });

  return ranges;
}

function readAdmitsArtifact(
  call: SearchAdapterCall,
  toolName: string,
  seq: number,
  part: string,
): boolean {
  return (
    call.context.artifactReadable === true &&
    call.admission.admit(formatArtifactLocator(toolName, seq, part))
  );
}

function lineBody(line: string): string {
  if (line.endsWith('\r\n')) return line.slice(0, -2);

  return line.endsWith('\n') ? line.slice(0, -1) : line;
}

function displayPiece(piece: string): string {
  return piece.length > GREP_LIMITS.lineCodeUnits
    ? `${piece.slice(0, GREP_LIMITS.lineCodeUnits)}…`
    : piece;
}

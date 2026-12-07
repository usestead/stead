import {
  compileGrepPatterns,
  splitSourceLines,
  splitSelectorSuffix,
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
import { readAdmitsArtifact } from './readable';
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

type PassageRange = { readonly start: number; readonly end: number };

function parseScope(scope: string): ArtifactScope | undefined {
  if (!scope.startsWith('artifact://')) return undefined;

  const { path, selector } = splitSelectorSuffix(scope);

  if (selector !== undefined) return undefined;

  if (path === 'artifact://') return { kind: 'all' };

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
    return { submitted: scope, prefix: scope };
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
    passages.push(...partPassages(target, part, call, patterns));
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

  for (const artifact of artifacts) {
    if (!readAdmitsArtifact(call.context, artifact.toolName, artifact.seq))
      return undefined;

    const found = await repository.findParts(
      call.context.chatId,
      artifact.toolName,
      artifact.seq,
    );

    if (found !== undefined)
      for (const summary of found.parts)
        targets.push({
          toolName: artifact.toolName,
          seq: artifact.seq,
          summary,
        });
  }

  return targets;
}

async function namedArtifactTargets(
  scope: Extract<ArtifactScope, { readonly kind: 'artifact' }>,
  call: SearchAdapterCall,
  repository: ArtifactsRepository,
): Promise<ReadonlyArray<ArtifactTarget> | undefined> {
  if (!readAdmitsArtifact(call.context, scope.toolName, scope.seq))
    return undefined;

  const found = await repository.findParts(
    call.context.chatId,
    scope.toolName,
    scope.seq,
  );

  if (found === undefined) return undefined;

  const parts =
    scope.part === undefined
      ? found.parts
      : found.parts.filter(({ name }) => name === scope.part);

  if (parts.length === 0) return undefined;

  return parts.map((summary) => ({
    toolName: scope.toolName,
    seq: scope.seq,
    summary,
  }));
}

function partPassages(
  target: ArtifactTarget,
  part: StoredPart,
  call: SearchAdapterCall,
  patterns: CompiledGrepPatterns,
): ReadonlyArray<GrepPassage> {
  const source = part.content.toString('utf8');
  const sourceLines = splitSourceLines(source);
  const pieces = artifactLinePieces(source);
  const withheld = withheldFindingLines(call.context, part, part.lineCount);
  const lines: Array<SourceLine> = [];
  let pieceIndex = 0;
  let artifactLine = 1;

  for (const sourceLine of sourceLines) {
    const body = lineBody(sourceLine);
    const pieceCount = artifactLinePieceCount(body);
    const linePieces = pieces.slice(pieceIndex, pieceIndex + pieceCount);
    const firstLine = artifactLine;
    let lineWithheld = false;

    for (let index = 0; index < pieceCount; index += 1) {
      if (withheld.has(firstLine + index)) lineWithheld = true;
    }

    lines.push({
      firstLine,
      pieces: linePieces,
      withheld: lineWithheld,
      matched: !lineWithheld && patterns.matches(body) === true,
    });

    pieceIndex += pieceCount;
    artifactLine += pieceCount;
  }

  return passagesForLines(
    target.toolName,
    target.seq,
    target.summary.name,
    lines,
  );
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
  const included = lines.slice(range.start, range.end + 1);

  const matches = included
    .filter(({ matched }) => matched)
    .map(({ firstLine }) => firstLine);

  const startLine = included[0]?.firstLine ?? 1;
  const last = included.at(-1);

  const endLine =
    last === undefined ? startLine : last.firstLine + last.pieces.length - 1;

  const content = included
    .flatMap(({ firstLine, pieces, matched }) =>
      pieces.map((piece, index) => {
        const line = firstLine + index;

        return `${matched && index === 0 ? '*' : ''}${line}: ${piece}`;
      }),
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

    for (let index = segmentStart; index <= segmentEnd; index += 1) {
      if (!lines[index]?.matched) continue;

      const start = Math.max(segmentStart, index - 1);
      const end = Math.min(segmentEnd, index + 1);
      const previous = ranges.at(-1);

      if (previous !== undefined && start <= previous.end) {
        ranges[ranges.length - 1] = {
          start: previous.start,
          end: Math.max(previous.end, end),
        };
      } else {
        ranges.push({ start, end });
      }
    }

    segmentStart = segmentEnd + 1;
  }

  return ranges;
}

function lineBody(line: string): string {
  if (line.endsWith('\r\n')) return line.slice(0, -2);

  return line.endsWith('\n') ? line.slice(0, -1) : line;
}

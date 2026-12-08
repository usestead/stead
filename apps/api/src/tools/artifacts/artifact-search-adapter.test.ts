import { drizzle } from 'drizzle-orm/postgres-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SearchAdapterCall } from '../../sdk';
import { bindOwnerRunner, type TenantRunner } from '../../db/tenant-db.service';
import { compileToolPermissionMap } from '../permissions/compile-permissions';
import {
  createGrepReadAdmission,
  type GrepReadAdmission,
} from '../search/core/grep-admission';
import type { ToolContext } from '../types';
import { ArtifactsRepository, type StoredPart } from './artifacts-repository';
import { ARTIFACT_SEARCH_ADAPTER } from './artifact-search-adapter';
import { artifactLineCount } from './lines';

const CHAT_ID = '00000000-0000-4000-8000-000000000001';
const OWNER_ID = 'owner-1';
const db = drizzle.mock();

const runner: TenantRunner = {
  runAs: (_owner, callback) => Promise.resolve(callback(db)),
};

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    configuredCredentials: [],
    userId: OWNER_ID,
    chatId: CHAT_ID,
    ownerDb: bindOwnerRunner(runner, OWNER_ID),
    artifactReadable: true,
    permissionPolicy: compileToolPermissionMap(
      { read: { allow: true } },
      'test',
    ),
    ...overrides,
  };
}

const admission: GrepReadAdmission = {
  admit: () => true,
  allows: () => true,
  refused: 0,
  recordRefusals: () => undefined,
};

function call(scope: string, pattern: string): SearchAdapterCall {
  return {
    context: context(),
    scope,
    index: 0,
    args: { patterns: [pattern], literal: true, ignoreCase: false },
    budget: {
      files: null,
      entries: null,
      bytes: 2_000_000,
      maxFileBytes: null,
      deadlineMs: 10_000,
      limit: 20,
      pageUnits: 20,
      fixedReserve: 0,
    },
    deadlineAt: Date.now() + 10_000,
    admission,
  };
}

function storedPart(source: string): StoredPart {
  return {
    contentType: 'text/plain',
    content: Buffer.from(source),
    lineCount: artifactLineCount(source),
    findings: null,
  };
}

function stubPart(source: string, name = 'stdout') {
  const part = storedPart(source);
  vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    parts: [
      { name, lineCount: part.lineCount, byteSize: part.content.byteLength },
    ],
  });
  vi.spyOn(ArtifactsRepository.prototype, 'readPart').mockResolvedValue(part);
}

afterEach(() => vi.restoreAllMocks());

describe('artifact search adapter', () => {
  it('A spilled command output is searched', async () => {
    const source = Array.from({ length: 40_000 }, (_, index) =>
      index === 31_001 ? 'ERROR' : `line ${index + 1}`,
    ).join('\n');

    stubPart(source);

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'ERROR'),
    );

    expect(result).toMatchObject({ outcome: 'complete' });
    expect(result.passages).toEqual([
      expect.objectContaining({
        locator: 'artifact://bash-12/stdout:L31001-31003',
        matches: [31_002],
        item: { locator: 'artifact://bash-12/stdout', kind: 'artifact' },
      }),
    ]);
  });

  it('A match across two pieces is found', async () => {
    stubPart(`${'x'.repeat(7998)}TOKEN\n`);

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'TOKEN'),
    );

    expect(result.passages).toEqual([
      expect.objectContaining({
        locator: 'artifact://bash-12/stdout:L1-2',
        matches: [1],
        content: `1: ${'x'.repeat(512)}…\n2: KEN`,
      }),
    ]);
  });

  it('uses the read admission for each part', async () => {
    const stdout = storedPart('needle stdout\n');
    const stderr = storedPart('needle stderr\n');

    vi.spyOn(ArtifactsRepository.prototype, 'listChat').mockResolvedValue([
      {
        toolName: 'bash',
        seq: 12,
        createdAt: new Date(),
        lineCount: 1,
        byteSize: stdout.content.byteLength + stderr.content.byteLength,
      },
    ]);
    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
      createdAt: new Date(),
      parts: [
        { name: 'stdout', lineCount: 1, byteSize: stdout.content.byteLength },
        { name: 'stderr', lineCount: 1, byteSize: stderr.content.byteLength },
      ],
    });
    vi.spyOn(ArtifactsRepository.prototype, 'readPart').mockImplementation(
      (_chatId, _toolName, _seq, part) =>
        Promise.resolve(part === 'stdout' ? stdout : stderr),
    );

    const request = call('artifact://bash-12', 'needle');

    const derivedDecision = vi.fn();

    const deniedStdout = context({
      permissionPolicy: compileToolPermissionMap(
        {
          read: {
            allow: true,
            reject: [{ field: 'path', regex: '/stdout$' }],
          },
        },
        'test',
      ),
      onDerivedDecision: derivedDecision,
    });

    const namedRequest = {
      ...request,
      scope: 'artifact://bash-12/stdout',
      context: deniedStdout,
      admission: createGrepReadAdmission(deniedStdout),
    };

    const named = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      namedRequest,
    );

    const wholeAdmission = createGrepReadAdmission(deniedStdout);

    const whole = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      context: deniedStdout,
      admission: wholeAdmission,
    });

    const bareAdmission = createGrepReadAdmission(deniedStdout);

    const bare = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      scope: 'artifact://',
      context: deniedStdout,
      admission: bareAdmission,
    });

    namedRequest.admission.recordRefusals();
    wholeAdmission.recordRefusals();
    bareAdmission.recordRefusals();

    const namedArtifactAdmission = createGrepReadAdmission(deniedStdout);

    const namedArtifact = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      scope: 'artifact://bash-12',
      context: deniedStdout,
      admission: namedArtifactAdmission,
    });

    namedArtifactAdmission.recordRefusals();

    expect(named).toMatchObject({
      outcome: 'unavailable',
      reason: 'not_found',
      passages: [],
    });
    expect(namedArtifact).toMatchObject({
      outcome: 'complete',
      passages: [
        expect.objectContaining({
          locator: 'artifact://bash-12/stderr:L1-1',
          content: '1: needle stderr',
        }),
      ],
    });
    expect(derivedDecision).toHaveBeenCalledTimes(4);

    for (const result of [whole, bare])
      expect(result.passages.map(({ content }) => content)).toEqual([
        '1: needle stderr',
      ]);
  });

  it('continues past refused artifacts in a bare scope', async () => {
    const allowed = storedPart('needle allowed\n');
    vi.spyOn(ArtifactsRepository.prototype, 'listChat').mockResolvedValue([
      {
        toolName: 'bash',
        seq: 1,
        createdAt: new Date(),
        lineCount: 1,
        byteSize: allowed.content.byteLength,
      },
      {
        toolName: 'search',
        seq: 2,
        createdAt: new Date(),
        lineCount: 1,
        byteSize: allowed.content.byteLength,
      },
    ]);
    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
      createdAt: new Date(),
      parts: [
        { name: 'stdout', lineCount: 1, byteSize: allowed.content.byteLength },
      ],
    });
    vi.spyOn(ArtifactsRepository.prototype, 'readPart').mockResolvedValue(
      allowed,
    );

    const request = call('artifact://', 'needle');

    const restricted = context({
      permissionPolicy: compileToolPermissionMap(
        {
          read: {
            allow: true,
            reject: [{ field: 'path', regex: '^artifact://bash-' }],
          },
        },
        'test',
      ),
    });

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      context: restricted,
      admission: createGrepReadAdmission(restricted),
    });

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      'artifact://search-2/stdout:L1-1',
    ]);
  });

  it('keeps a match after a maximum-sized context line', async () => {
    stubPart(`${'x'.repeat(16_000_000)}\nneedle`);

    const request = call('artifact://bash-12/stdout', 'needle');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      budget: { ...request.budget, bytes: 20_000_000 },
    });

    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]?.locator).toBe(
      'artifact://bash-12/stdout:L2001-2001',
    );
    expect(result.passages[0]?.matches).toEqual([2001]);
    expect(result.passages[0]?.content).toBe('2001: needle');
  });

  it('keeps a later match after a maximum-sized context line', async () => {
    stubPart(`needle\n${'x'.repeat(16_000_000)}\nneedle`);

    const request = call('artifact://bash-12/stdout', 'needle');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      budget: { ...request.budget, bytes: 20_000_000 },
    });

    expect(result.passages.map((passage) => passage.matches)).toEqual([
      [1],
      [2002],
    ]);
    expect(result.passages[1]?.locator).toBe(
      'artifact://bash-12/stdout:L2002-2002',
    );
  });

  it('covers every piece of a matched line longer than the passage bound', async () => {
    stubPart(`${'x'.repeat(16_000_000)}needle\ncontext`);

    const request = call('artifact://bash-12/stdout', 'needle');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      budget: { ...request.budget, bytes: 20_000_000 },
    });

    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]?.locator).toBe(
      'artifact://bash-12/stdout:L1-2001',
    );
    expect(result.passages[0]?.matches).toEqual([1]);
    expect(result.passages[0]?.content).toContain('needle');
    expect(result.passages[0]?.content).not.toContain('context');
  });

  it('moves a whole matched multi-piece line into the next passage', async () => {
    const singlePieceLines = Array.from({ length: 1999 }, () => 'needle').join(
      '\n',
    );

    const twoPieceLine = `needle${'x'.repeat(7995)}`;

    stubPart(`${singlePieceLines}\n${twoPieceLine}`);

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'needle'),
    );

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      'artifact://bash-12/stdout:L1-1999',
      'artifact://bash-12/stdout:L2000-2001',
    ]);
    expect(result.passages[1]?.matches).toEqual([2000]);
    expect(result.passages[1]?.content).toContain('2001: ');
  });

  it('merges touching context windows and stores unmarked line prefixes', async () => {
    stubPart('first\nneedle two\nthird\nfourth\nneedle five\nsixth\n');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'needle'),
    );

    expect(result.passages).toEqual([
      expect.objectContaining({
        locator: 'artifact://bash-12/stdout:L1-6',
        content:
          '1: first\n2: needle two\n3: third\n4: fourth\n5: needle five\n6: sixth',
      }),
    ]);
  });

  it('bounds displayed lines and partitions long passages', async () => {
    stubPart('x'.repeat(600) + '\n');

    const longLine = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'x'),
    );

    expect(longLine.passages[0]?.content).toBe(`1: ${'x'.repeat(512)}…`);

    stubPart('x'.repeat(512) + '\n');

    const boundaryLine = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'x'),
    );

    expect(boundaryLine.passages[0]?.content).toBe(`1: ${'x'.repeat(512)}`);

    stubPart(Array.from({ length: 4001 }, () => 'needle').join('\n'));

    const longRun = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'needle'),
    );

    expect(longRun.passages.map(({ locator }) => locator)).toEqual([
      'artifact://bash-12/stdout:L1-2000',
      'artifact://bash-12/stdout:L2001-4000',
      'artifact://bash-12/stdout:L4001-4001',
    ]);
    stubPart(
      `${Array.from({ length: 2000 }, () => 'needle').join('\n')}\ncontext`,
    );

    const boundedContext = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'needle'),
    );

    expect(boundedContext.passages[0]?.locator).toBe(
      'artifact://bash-12/stdout:L1-2000',
    );
    expect(boundedContext.passages[0]?.content).not.toContain('2001: context');
  });

  it('accepts an uppercase artifact scheme', async () => {
    stubPart('needle\n');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('ARTIFACT://bash-12/stdout', 'needle'),
    );

    expect(result).toMatchObject({ outcome: 'complete' });
    expect(result.passages).toHaveLength(1);
  });

  it('refuses selector scopes before repository access', () => {
    const readPart = vi.spyOn(ArtifactsRepository.prototype, 'readPart');

    expect(
      ARTIFACT_SEARCH_ADAPTER.refuse('artifact://bash-12/stdout:1-2'),
    ).toMatchObject({ type: 'invalid_path' });
    expect(readPart).not.toHaveBeenCalled();
  });

  it('searches bare artifacts in ascending sequence order', async () => {
    const first = storedPart('needle one\n');
    const second = storedPart('needle two\n');

    const readPart = vi
      .spyOn(ArtifactsRepository.prototype, 'readPart')
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);

    vi.spyOn(ArtifactsRepository.prototype, 'listChat').mockResolvedValue([
      {
        toolName: 'bash',
        seq: 1,
        createdAt: new Date(),
        lineCount: 1,
        byteSize: first.content.byteLength,
      },
      {
        toolName: 'search',
        seq: 2,
        createdAt: new Date(),
        lineCount: 1,
        byteSize: second.content.byteLength,
      },
    ]);
    vi.spyOn(ArtifactsRepository.prototype, 'findParts')
      .mockResolvedValueOnce({
        createdAt: new Date(),
        parts: [{ name: '', lineCount: 1, byteSize: first.content.byteLength }],
      })
      .mockResolvedValueOnce({
        createdAt: new Date(),
        parts: [
          { name: '', lineCount: 1, byteSize: second.content.byteLength },
        ],
      });

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://', 'needle'),
    );

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      'artifact://bash-1:L1-1',
      'artifact://search-2:L1-1',
    ]);
    expect(
      readPart.mock.calls.map(([, toolName, seq]) => [toolName, seq]),
    ).toEqual([
      ['bash', 1],
      ['search', 2],
    ]);
  });

  it('withholds a denied finding across split artifact pieces', async () => {
    const part: StoredPart = {
      ...storedPart(`${'x'.repeat(7998)}secret needle\n`),
      findings: {
        version: 1,
        findings: [
          {
            locators: ['/home/u/secrets/file.ts'],
            rule: 'allow_only',
            start: 2,
            end: 2,
          },
        ],
      },
    };

    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
      createdAt: new Date(),
      parts: [
        {
          name: 'stdout',
          lineCount: part.lineCount,
          byteSize: part.content.byteLength,
        },
      ],
    });
    vi.spyOn(ArtifactsRepository.prototype, 'readPart').mockResolvedValue(part);

    const denied = context({
      permissionPolicy: compileToolPermissionMap(
        {
          read: {
            allow: true,
            reject: [{ field: 'path', regex: '^/home/u/secrets/' }],
          },
        },
        'test',
      ),
    });

    const request = call('artifact://bash-12/stdout', 'needle');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      context: denied,
    });

    expect(result.passages).toEqual([]);
  });

  it('does not match or include a withheld source line as context', async () => {
    const part: StoredPart = {
      ...storedPart('public before\nsecret needle\npublic after\n'),
      findings: {
        version: 1,
        findings: [
          {
            locators: ['/home/u/secrets/file.ts'],
            rule: 'allow_only',
            start: 2,
            end: 2,
          },
        ],
      },
    };

    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
      createdAt: new Date(),
      parts: [
        {
          name: 'stdout',
          lineCount: part.lineCount,
          byteSize: part.content.byteLength,
        },
      ],
    });
    vi.spyOn(ArtifactsRepository.prototype, 'readPart').mockResolvedValue(part);

    const callContext = context({
      permissionPolicy: compileToolPermissionMap(
        {
          read: {
            allow: true,
            reject: [{ field: 'path', regex: '^/home/u/secrets/' }],
          },
        },
        'test',
      ),
    });

    const request = call('artifact://bash-12/stdout', 'needle');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      args: { ...request.args, patterns: ['needle', 'public'] },
      context: callContext,
    });

    expect(result.passages).toHaveLength(2);
    expect(result.passages.map(({ matches }) => matches)).toEqual([[1], [3]]);
    expect(
      result.passages.map(({ content }) => content).join('\n'),
    ).not.toContain('secret needle');
  });

  it('declares its supported scheme and search modes', () => {
    expect(ARTIFACT_SEARCH_ADAPTER).toMatchObject({
      scheme: 'artifact',
      modes: ['regex', 'literal'],
    });
  });
  it('rejects malformed artifact scopes without touching storage', () => {
    const findParts = vi.spyOn(ArtifactsRepository.prototype, 'findParts');

    expect(
      ARTIFACT_SEARCH_ADAPTER.refuse('artifact://bash-12/stdout'),
    ).toBeUndefined();
    expect(
      ARTIFACT_SEARCH_ADAPTER.refuse('artifact://bash-0/stdout'),
    ).toMatchObject({
      type: 'invalid_path',
    });
    expect(
      ARTIFACT_SEARCH_ADAPTER.refuse('artifact://bash-12/stdout:1-2'),
    ).toMatchObject({
      type: 'invalid_path',
    });
    expect(findParts).not.toHaveBeenCalled();
  });

  it('does not search for an empty owner identity', async () => {
    const findParts = vi.spyOn(ArtifactsRepository.prototype, 'findParts');

    for (const userId of ['', '   ']) {
      const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
        ...call('artifact://bash-12/stdout', 'needle'),
        context: context({ userId }),
      });

      expect(result).toEqual({
        outcome: 'unavailable',
        reason: 'not_found',
        passages: [],
      });
    }

    expect(findParts).not.toHaveBeenCalled();
  });

  it('returns invalid_pattern for an invalid regular expression', async () => {
    const findParts = vi.spyOn(ArtifactsRepository.prototype, 'findParts');
    const request = call('artifact://bash-12/stdout', '[');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('regex', request);

    expect(result).toEqual({
      outcome: 'unavailable',
      reason: 'invalid_pattern',
      passages: [],
    });
    expect(findParts).not.toHaveBeenCalled();
  });

  it('distinguishes literal and regular-expression matching', async () => {
    stubPart('axb\n');

    const request = call('artifact://bash-12/stdout', 'a.b');
    const literal = await ARTIFACT_SEARCH_ADAPTER.produce('literal', request);
    const regex = await ARTIFACT_SEARCH_ADAPTER.produce('regex', request);

    expect(literal.passages).toEqual([]);
    expect(regex.passages).toHaveLength(1);
    expect(regex.passages[0]?.matches).toEqual([1]);
  });

  it('stops at the deadline before reading an artifact', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(100);
    const readPart = vi.spyOn(ArtifactsRepository.prototype, 'readPart');

    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
      createdAt: new Date(),
      parts: [{ name: 'stdout', lineCount: 1, byteSize: 7 }],
    });

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...call('artifact://bash-12/stdout', 'needle'),
      deadlineAt: 100,
    });

    expect(result).toMatchObject({
      outcome: 'stopped',
      reason: 'deadline',
      passages: [],
      bytesRead: 0,
    });
    expect(readPart).not.toHaveBeenCalled();
  });
  it('stops during line scanning and preserves passages already found', async () => {
    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
      createdAt: new Date(),
      parts: [{ name: 'stdout', lineCount: 21, byteSize: 136 }],
    });
    vi.spyOn(ArtifactsRepository.prototype, 'readPart').mockResolvedValue(
      storedPart(
        `needle\n${Array.from({ length: 20 }, () => 'other').join('\n')}`,
      ),
    );
    const request = call('artifact://bash-12/stdout', 'needle');
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => ++now);

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      args: { ...request.args, patterns: ['needle', 'other'] },
      deadlineAt: 10,
    });

    expect(result).toMatchObject({
      outcome: 'stopped',
      reason: 'deadline',
      passages: [
        expect.objectContaining({
          locator: 'artifact://bash-12/stdout:L1-2',
          matches: [1, 2],
        }),
      ],
    });
  });
  it('stops after a repository wait consumes the deadline', async () => {
    const request = call('artifact://bash-12/stdout', 'needle');
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => ++now);
    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
      createdAt: new Date(),
      parts: [{ name: 'stdout', lineCount: 1, byteSize: 7 }],
    });
    const readPart = vi.spyOn(ArtifactsRepository.prototype, 'readPart');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      deadlineAt: 2,
    });

    expect(result).toMatchObject({
      outcome: 'stopped',
      reason: 'deadline',
      passages: [],
    });
    expect(readPart).not.toHaveBeenCalled();
  });

  it('reads a part that exactly fits the remaining byte budget', async () => {
    const first = storedPart('needle\n');

    const readPart = vi
      .spyOn(ArtifactsRepository.prototype, 'readPart')
      .mockResolvedValue(first);

    vi.spyOn(ArtifactsRepository.prototype, 'listChat').mockResolvedValue(
      [4, 6].map((byteSize, index) => ({
        toolName: 'bash',
        seq: index + 1,
        createdAt: new Date(),
        lineCount: 1,
        byteSize,
      })),
    );
    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockImplementation(
      (_chatId, _toolName, seq) =>
        Promise.resolve({
          createdAt: new Date(),
          parts: [
            {
              name: 'stdout',
              lineCount: 1,
              byteSize: seq === 1 ? 4 : 6,
            },
          ],
        }),
    );

    const request = call('artifact://', 'needle');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      budget: { ...request.budget, bytes: 10 },
    });

    expect(result).toMatchObject({ outcome: 'complete', bytesRead: 10 });
    expect(readPart).toHaveBeenCalledTimes(2);
  });

  it('stops before a part that exceeds the remaining byte budget', async () => {
    const first = storedPart('needle\n');

    const readPart = vi
      .spyOn(ArtifactsRepository.prototype, 'readPart')
      .mockResolvedValue(first);

    vi.spyOn(ArtifactsRepository.prototype, 'listChat').mockResolvedValue(
      [4, 7].map((byteSize, index) => ({
        toolName: 'bash',
        seq: index + 1,
        createdAt: new Date(),
        lineCount: 1,
        byteSize,
      })),
    );
    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockImplementation(
      (_chatId, _toolName, seq) =>
        Promise.resolve({
          createdAt: new Date(),
          parts: [
            {
              name: 'stdout',
              lineCount: 1,
              byteSize: seq === 1 ? 4 : 7,
            },
          ],
        }),
    );

    const request = call('artifact://', 'needle');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      budget: { ...request.budget, bytes: 10 },
    });

    expect(result).toMatchObject({
      outcome: 'stopped',
      reason: 'byte_bound',
      bytesRead: 4,
    });
    expect(readPart).toHaveBeenCalledTimes(1);
  });

  it('counts exact byte budgets and stops before a following part', async () => {
    const first = storedPart('needle\n');

    const readPart = vi
      .spyOn(ArtifactsRepository.prototype, 'readPart')
      .mockResolvedValue(first);

    vi.spyOn(ArtifactsRepository.prototype, 'listChat').mockResolvedValue(
      [first.content.byteLength, 0].map((byteSize, index) => ({
        toolName: 'bash',
        seq: index + 1,
        createdAt: new Date(),
        lineCount: 1,
        byteSize,
      })),
    );
    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockImplementation(
      (_chatId, _toolName, seq) =>
        Promise.resolve({
          createdAt: new Date(),
          parts: [
            {
              name: 'stdout',
              lineCount: 1,
              byteSize: seq === 1 ? first.content.byteLength : 0,
            },
          ],
        }),
    );

    const request = call('artifact://', 'needle');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      budget: { ...request.budget, bytes: first.content.byteLength },
    });

    expect(result).toMatchObject({ outcome: 'stopped', reason: 'byte_bound' });
    expect(result.bytesRead).toBe(first.content.byteLength);
    expect(readPart).toHaveBeenCalledTimes(1);
  });

  it('strips CRLF and limits each part to twenty passages', async () => {
    const source = Array.from({ length: 103 }, (_, index) =>
      index % 5 === 2 ? 'needle' : 'context',
    ).join('\r\n');

    stubPart(source);

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'needle'),
    );

    expect(result.passages).toHaveLength(20);
    expect(result.passages[0]?.content).toBe(
      '2: context\n3: needle\n4: context',
    );
    expect(result.passages[19]).toMatchObject({ truncated: true });
    expect(
      result.passages
        .slice(0, 19)
        .every(({ truncated }) => truncated === undefined),
    ).toBe(true);
    expect(result.passages[0]?.content).not.toContain('\r');

    stubPart(
      Array.from({ length: 98 }, (_, index) =>
        index % 5 === 2 ? 'needle' : 'context',
      ).join('\n'),
    );

    const exactlyCapped = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      call('artifact://bash-12/stdout', 'needle'),
    );

    expect(exactlyCapped.passages).toHaveLength(20);
    expect(
      exactlyCapped.passages.every(({ truncated }) => truncated === undefined),
    ).toBe(true);
  });
  it('keeps public lines searchable around a withheld line', async () => {
    const part: StoredPart = {
      ...storedPart('public before\nsecret needle\npublic after\n'),
      findings: {
        version: 1,
        findings: [
          {
            locators: ['/home/u/secrets/file.ts'],
            rule: 'allow_only',
            start: 2,
            end: 2,
          },
        ],
      },
    };

    vi.spyOn(ArtifactsRepository.prototype, 'findParts').mockResolvedValue({
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      parts: [
        {
          name: 'stdout',
          lineCount: part.lineCount,
          byteSize: part.content.byteLength,
        },
      ],
    });
    vi.spyOn(ArtifactsRepository.prototype, 'readPart').mockResolvedValue(part);

    const denied = context({
      permissionPolicy: compileToolPermissionMap(
        {
          read: {
            allow: true,
            reject: [{ field: 'path', regex: '^/home/u/secrets/' }],
          },
        },
        'test',
      ),
    });

    const request = call('artifact://bash-12/stdout', 'public');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      context: denied,
    });

    expect(result.passages.map(({ content }) => content)).toEqual([
      '1: public before',
      '3: public after',
    ]);
    expect(
      result.passages.map(({ content }) => content).join('\n'),
    ).not.toContain('secret needle');
  });
  it.each([
    {
      line: 143,
      scope: 'artifact://bash-12/stdout',
      dateCall: 1,
      outcome: 'stopped',
    },
    {
      line: 168,
      scope: 'artifact://bash-12/stdout',
      dateCall: 4,
      outcome: 'stopped',
    },
    {
      line: 172,
      scope: 'artifact://bash-12/stdout',
      dateCall: 5,
      outcome: 'stopped',
    },
    {
      line: 197,
      scope: 'artifact://bash-12/stdout',
      dateCall: 6,
      outcome: 'stopped',
    },
    { line: 233, scope: 'artifact://', dateCall: 2, outcome: 'stopped' },
    { line: 236, scope: 'artifact://', dateCall: 3, outcome: 'stopped' },
    { line: 244, scope: 'artifact://', dateCall: 4, outcome: 'stopped' },
    { line: 249, scope: 'artifact://', dateCall: 5, outcome: 'stopped' },
    {
      line: 276,
      scope: 'artifact://bash-12/stdout',
      dateCall: 2,
      outcome: 'stopped',
    },
    {
      line: 383,
      scope: 'artifact://bash-12/stdout',
      dateCall: 7,
      outcome: 'stopped',
    },
    {
      line: 389,
      scope: 'artifact://bash-12/stdout',
      dateCall: 8,
      outcome: 'stopped',
    },
  ])(
    'honors deadline equality in artifact search line $line',
    async ({ scope, dateCall, outcome }) => {
      const part = storedPart('needle\n');

      const findParts = vi
        .spyOn(ArtifactsRepository.prototype, 'findParts')
        .mockResolvedValue({
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          parts: [
            { name: 'stdout', lineCount: 1, byteSize: part.content.byteLength },
          ],
        });

      const listChat = vi
        .spyOn(ArtifactsRepository.prototype, 'listChat')
        .mockResolvedValue([
          {
            toolName: 'bash',
            seq: 12,
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
            lineCount: 1,
            byteSize: part.content.byteLength,
          },
        ]);

      const readPart = vi
        .spyOn(ArtifactsRepository.prototype, 'readPart')
        .mockResolvedValue(part);

      const deadlineAt = 1000;

      const request = call(scope, 'needle');

      const matcherRequest =
        dateCall === 8
          ? {
              ...request,
              args: { ...request.args, patterns: ['not-there', 'needle'] },
            }
          : request;

      let nowCalls = 0;
      vi.spyOn(Date, 'now').mockImplementation(() => {
        nowCalls += 1;

        return nowCalls >= dateCall ? deadlineAt : 0;
      });

      const result = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
        ...matcherRequest,
        deadlineAt,
      });

      expect(result.outcome).toBe(outcome);

      if (outcome === 'stopped')
        expect(result).toMatchObject({
          outcome: 'stopped',
          reason: 'deadline',
        });

      expect(readPart).toHaveBeenCalledTimes(
        [6, 7, 8].includes(dateCall) ? 1 : 0,
      );

      if (scope === 'artifact://') {
        expect(listChat).toHaveBeenCalledTimes(1);
        expect(findParts).toHaveBeenCalledTimes(dateCall >= 4 ? 1 : 0);
      } else {
        expect(listChat).not.toHaveBeenCalled();
        expect(findParts).toHaveBeenCalledTimes(dateCall === 1 ? 0 : 1);
      }

      expect(nowCalls).toBeGreaterThanOrEqual(dateCall);
    },
  );
});

import { drizzle } from 'drizzle-orm/postgres-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SearchAdapterCall } from '../../sdk';
import { bindOwnerRunner, type TenantRunner } from '../../db/tenant-db.service';
import { compileToolPermissionMap } from '../permissions/compile-permissions';
import type { GrepReadAdmission } from '../search/core/grep-admission';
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
    });

    const named = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      scope: 'artifact://bash-12/stdout',
      context: deniedStdout,
    });

    const whole = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      context: deniedStdout,
    });

    const bare = await ARTIFACT_SEARCH_ADAPTER.produce('literal', {
      ...request,
      scope: 'artifact://',
      context: deniedStdout,
    });

    expect(named).toMatchObject({
      outcome: 'unavailable',
      reason: 'not_found',
      passages: [],
    });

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
    vi.spyOn(ArtifactsRepository.prototype, 'readPart').mockImplementation(
      (_chatId, toolName) =>
        Promise.resolve(toolName === 'search' ? allowed : undefined),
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
    });

    expect(result.passages.map(({ locator }) => locator)).toEqual([
      'artifact://search-2/stdout:L1-1',
    ]);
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
});

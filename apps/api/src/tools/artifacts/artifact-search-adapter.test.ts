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

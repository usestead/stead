import { renderSearchText } from '@workspace/native-file-tools';
import { drizzle } from 'drizzle-orm/postgres-js';

import {
  type FsGrepPassage,
  type FsGrepSuccess,
} from '@workspace/machine-protocol';
import { MachineConnector } from '../machines/machine-connector.service';
import { createProtocolPeer } from '../testing/machine-protocol-peer';
import { compileTestPermissionPolicy } from '../testing/tool-permission-policy';
import { bindOwnerRunner } from '../db/tenant-db.service';
import { searchInputSchema, searchTool } from './search-tool';
import {
  groupGrepResults,
  type GrepToolError,
  unavailableSearchReason,
} from './search/core/grep-results';
import { type ToolContext, type ToolResult } from './types';

const emptyPage = (results: ReadonlyArray<FsGrepPassage>): FsGrepSuccess => ({
  ok: true,
  results,
  complete: true,
  warnings: [],
  consumed: { files: results.length, entries: results.length, bytes: 0 },
  progressed: false,
});

function fixture(options: Parameters<typeof createProtocolPeer>[0] = {}) {
  const peer = createProtocolPeer({
    answers: {
      'fs.stat': { value: { kind: 'directory', isLink: false } },
      'fs.grep': { value: emptyPage([]) },
      ...options.answers,
    },
    ...options,
  });

  const connector = new MachineConnector({
    machines: {
      ssh: { knownHostsFile: '/dev/null' },
      hosts: { test: { destination: 'test' } },
    },
    hubVersion: 'test',
    bindIdentity: () => Promise.resolve('match'),
    transportFactory: peer.factory,
    handshakeTimeoutMs: 1000,
  });

  const db = drizzle.mock();

  const context: ToolContext = {
    userId: 'owner',
    chatId: 'chat',
    runId: 'run',
    toolCallId: 'call',
    timeoutMs: 35_000,
    permissionPolicy: compileTestPermissionPolicy(['search']),
    ownerDb: bindOwnerRunner(
      {
        runAs: <T>(_owner: string, callback: (tx: typeof db) => Promise<T>) =>
          callback(db),
      },
      'owner',
    ),
    machines: connector,
    machineStatus: { list: () => Promise.resolve([]) },
    machineAttemptKey: 'attempt',
    searchBounds: {
      maxFilesExamined: 5000,
      maxEntriesListed: 20_000,
      maxBytesRead: 32 * 1024 * 1024,
      maxFileBytes: null,
    },
    configuredCredentials: [],
  };

  return { peer, context };
}

function runSearch(context: ToolContext, args: unknown): Promise<ToolResult> {
  const parsed = searchInputSchema.safeParse(args);

  if (!parsed.success) throw new Error('test arguments must be valid');

  return Promise.resolve(searchTool.execute(context, parsed.data));
}

describe('search scope regressions', () => {
  it('keeps unavailable reasons exact and refuses ordinary validation failures as unavailable', () => {
    const unavailable = [
      'machine_unavailable',
      'machine_not_found',
      'machine_identity_mismatch',
      'machine_update_required',
      'machine_protocol_error',
      'machine_unusable',
      'path_not_registered',
      'timed_out',
      'limit_reached',
      'knowledge_space_unavailable',
      'knowledge_space_not_configured',
      'knowledge_space_not_found',
      'skill_catalog_unavailable',
      'skill_unavailable',
      'not_found',
    ] as const;

    for (const type of unavailable) {
      const error: GrepToolError = { status: 'error', type, message: type };

      expect(unavailableSearchReason(error)).toBe(type);
    }

    expect(
      unavailableSearchReason({
        status: 'error',
        type: 'invalid_path',
        message: 'bad path',
      }),
    ).toBeUndefined();

    expect(
      unavailableSearchReason({
        status: 'error',
        type: 'invalid_input',
        message: 'bad input',
      }),
    ).toBeUndefined();
  });

  it('groups passages by parsed file locator while preserving order, kinds, and payloads', () => {
    const passages = [
      { locator: 'kb://space/doc.md:L2-3', content: 'first', matches: [2] },
      { locator: 'kb://space/doc.md:L5-5', content: 'second', matches: [5] },
      {
        locator: 'skill://guide/readme.md:L1-1',
        content: 'skill',
        matches: [1],
      },
      {
        locator: 'machine://test/root/a.ts:L3-3',
        content: 'file',
        matches: [3],
      },
    ];

    const grouped = groupGrepResults({
      status: 'success',
      results: passages,
      complete: true,
      warnings: [],
    });

    expect(grouped).toMatchObject({
      status: 'success',
      results: [
        {
          locator: 'kb://space/doc.md',
          kind: 'knowledge',
          passages: passages.slice(0, 2),
        },
        {
          locator: 'skill://guide/readme.md',
          kind: 'skill',
          passages: [passages[2]],
        },
        {
          locator: 'machine://test/root/a.ts',
          kind: 'file',
          passages: [passages[3]],
        },
      ],
    });
    expect(
      groupGrepResults({
        status: 'error',
        type: 'not_found',
        message: 'missing',
      }),
    ).toEqual({ status: 'error', type: 'not_found', message: 'missing' });
  });

  it('walks submitted Machine scopes sequentially and preserves a healthy result after an unavailable scope', async () => {
    const passage: FsGrepPassage = {
      path: 'a.ts',
      startLine: 1,
      endLine: 1,
      content: '1: needle',
      matches: [1],
    };

    const { peer, context } = fixture({
      answers: {
        'fs.grep': { value: emptyPage([passage]) },
        'fs.stat': { value: { kind: 'directory', isLink: false } },
      },
    });

    const result = await runSearch(context, {
      patterns: ['needle'],
      scopes: ['machine://missing/root/**', 'machine://test/root/**'],
    });

    expect(result).toMatchObject({
      status: 'success',
      results: [{ locator: 'machine://test/root/a.ts' }],
      scopes: [
        {
          scope: 'machine://missing/root/**',
          outcome: 'unavailable',
          reason: 'machine_not_found',
        },
        { scope: 'machine://test/root/**', outcome: 'complete' },
      ],
    });
    const methods = (await peer.session(0)).calls.map(({ method }) => method);
    expect(methods).toEqual(['fs.grep']);
  });
  it('protects scope spellings in rendered and returned search results', async () => {
    const secret = 'configured-secret';
    const { context } = fixture();

    const protectedContext: ToolContext = {
      ...context,
      searchBounds: {
        ...context.searchBounds!,
        rerank: { model: 'decision-model' },
      },
      decisions: {
        judgeCandidates: vi.fn(),
        presentationProtector: () =>
          Promise.resolve((text: string) =>
            text.replaceAll(secret, '[protected]'),
          ),
      },
    };

    const result = await runSearch(protectedContext, {
      patterns: ['needle'],
      scopes: [`machine://missing/root/${secret}/**`],
    });

    expect(result).toMatchObject({
      scopes: [{ scope: 'machine://missing/root/[protected]/**' }],
    });
    expect(renderSearchText(result)).toContain(
      'machine://missing/root/[protected]/**',
    );
    expect(renderSearchText(result)).not.toContain(secret);
  });

  it('keeps long unavailable-scope notices within the inline rendering limit', async () => {
    const passage: FsGrepPassage = {
      path: 'a.ts',
      startLine: 1,
      endLine: 25,
      content: Array.from(
        { length: 25 },
        (_, index) => `${index + 1}: ${'x'.repeat(480)}`,
      ).join('\n'),
      matches: [1],
    };

    const { context } = fixture({
      answers: { 'fs.grep': { value: emptyPage([passage]) } },
    });

    const scopes = [
      'machine://test/root/**',
      ...['a', 'b'].map(
        (letter) => `machine://missing/${letter.repeat(1880)}/**`,
      ),
    ];

    const result = await runSearch(context, {
      patterns: ['needle'],
      scopes,
    });

    const rendered = renderSearchText(result);

    expect(result).toMatchObject({
      scopes: [
        { outcome: 'complete' },
        { outcome: 'unavailable' },
        { outcome: 'unavailable' },
      ],
    });

    expect(rendered.length).toBeLessThanOrEqual(15_000);
  });

  it('keeps an overlapping scope match in its own consecutive run', async () => {
    const passage: FsGrepPassage = {
      path: 'a.ts',
      startLine: 1,
      endLine: 1,
      content: '1: needle',
      matches: [1],
    };

    const { context } = fixture({
      answers: { 'fs.grep': { value: emptyPage([passage]) } },
    });

    const result = await runSearch(context, {
      patterns: ['needle'],
      scopes: ['machine://test/root/**', 'machine://test/root/**'],
    });

    expect(result).toMatchObject({
      status: 'success',
      results: [
        {
          locator: 'machine://test/root/a.ts',
          passages: [{ locator: 'machine://test/root/a.ts:L1-1' }],
        },
        {
          locator: 'machine://test/root/a.ts',
          passages: [{ locator: 'machine://test/root/a.ts:L1-1' }],
        },
      ],
    });
  });

  it('stops later probes with the exhausted shared bound while retaining earlier matches', async () => {
    const passage: FsGrepPassage = {
      path: 'a.ts',
      startLine: 1,
      endLine: 1,
      content: '1: needle',
      matches: [1],
    };

    const { peer, context } = fixture({
      answers: { 'fs.grep': { value: emptyPage([passage]) } },
    });

    const boundedContext: ToolContext = {
      ...context,
      searchBounds: {
        maxFilesExamined: 1,
        maxEntriesListed: null,
        maxBytesRead: null,
        maxFileBytes: null,
      },
    };

    const result = await runSearch(boundedContext, {
      patterns: ['needle'],
      scopes: ['machine://test/root/a/**', 'machine://test/root/b/exact.txt'],
    });

    expect(result).toMatchObject({
      status: 'success',
      complete: false,
      results: [{ locator: 'machine://test/root/a/a.ts' }],
      scopes: [
        { scope: 'machine://test/root/a/**', outcome: 'complete' },
        {
          scope: 'machine://test/root/b/exact.txt',
          outcome: 'stopped',
          reason: 'file_bound',
        },
      ],
    });
    expect((await peer.session(0)).calls.map(({ method }) => method)).toEqual([
      'fs.grep',
    ]);
  });

  it('forwards the literal and case options to the Machine walk', async () => {
    const { peer, context } = fixture();

    await runSearch(context, {
      patterns: ['Needle'],
      literal: true,
      ignoreCase: true,
      scopes: ['machine://test/root/**'],
    });

    const grep = (await peer.session(0)).calls.find(
      ({ method }) => method === 'fs.grep',
    );

    expect(grep?.params).toMatchObject({ literal: true, ignoreCase: true });
  });

  it('keeps at most limit corpus items inline', async () => {
    const passages: Array<FsGrepPassage> = ['a.ts', 'b.ts'].map((path) => ({
      path,
      startLine: 1,
      endLine: 1,
      content: '1: needle',
      matches: [1],
    }));

    const { context } = fixture({
      answers: { 'fs.grep': { value: emptyPage(passages) } },
    });

    const limited = await runSearch(context, {
      patterns: ['needle'],
      limit: 1,
      scopes: ['machine://test/root/**'],
    });

    const unlimited = await runSearch(context, {
      patterns: ['needle'],
      scopes: ['machine://test/root/**'],
    });

    expect(limited).toMatchObject({
      results: [{ locator: 'machine://test/root/a.ts' }],
    });
    expect(limited.status === 'success' && limited.results).toHaveLength(1);
    expect(unlimited.status === 'success' && unlimited.results).toHaveLength(2);
  });

  it('stops later scopes at the shared entry bound', async () => {
    const passage: FsGrepPassage = {
      path: 'a.ts',
      startLine: 1,
      endLine: 1,
      content: '1: needle',
      matches: [1],
    };

    const { peer, context } = fixture({
      answers: { 'fs.grep': { value: emptyPage([passage]) } },
    });

    const result = await runSearch(
      {
        ...context,
        searchBounds: {
          maxFilesExamined: null,
          maxEntriesListed: 1,
          maxBytesRead: null,
          maxFileBytes: null,
        },
      },
      {
        patterns: ['needle'],
        scopes: ['machine://test/root/a/**', 'machine://test/root/b/**'],
      },
    );

    expect(result).toMatchObject({
      complete: false,
      scopes: [
        { scope: 'machine://test/root/a/**', outcome: 'complete' },
        {
          scope: 'machine://test/root/b/**',
          outcome: 'stopped',
          reason: 'entry_bound',
        },
      ],
    });
    expect(
      (await peer.session(0)).calls.filter(
        ({ method }) => method === 'fs.grep',
      ),
    ).toHaveLength(1);
  });

  it('stops later scopes at the call deadline with the deadline reason', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);

    try {
      const { peer, context } = fixture({
        answer: (call) => {
          if (call.method !== 'fs.grep') return undefined;
          // The first scope's walk outlives the whole call deadline.
          now += 10 * 60 * 1000;

          return { value: emptyPage([]) };
        },
      });

      const result = await runSearch(context, {
        patterns: ['needle'],
        scopes: ['machine://test/root/a/**', 'machine://test/root/b/exact.txt'],
      });

      expect(result).toMatchObject({
        complete: false,
        scopes: [
          { scope: 'machine://test/root/a/**', outcome: 'complete' },
          {
            scope: 'machine://test/root/b/exact.txt',
            outcome: 'stopped',
            reason: 'deadline',
          },
        ],
      });
      // No later scope is resolved once the deadline passed: no `fs.stat`.
      expect((await peer.session(0)).calls.map(({ method }) => method)).toEqual(
        ['fs.grep'],
      );
    } finally {
      clock.mockRestore();
    }
  });

  it('charges a failed Machine scope for the pages it already walked', async () => {
    let pages = 0;

    const { peer, context } = fixture({
      answer: (call) => {
        if (call.method !== 'fs.grep') return undefined;
        pages += 1;

        // The first scope walks one file, then its daemon fails.
        if (pages === 1)
          return {
            value: {
              ...emptyPage([]),
              complete: false,
              cursor: 'next',
              progressed: true,
              consumed: { files: 1, entries: 1, bytes: 0 },
            },
          };

        if (pages === 2) return { error: 'internal' };

        return { value: emptyPage([]) };
      },
    });

    const result = await runSearch(
      {
        ...context,
        searchBounds: {
          maxFilesExamined: 3,
          maxEntriesListed: null,
          maxBytesRead: null,
          maxFileBytes: null,
        },
      },
      {
        patterns: ['needle'],
        scopes: ['machine://test/root/a/**', 'machine://test/root/b/**'],
      },
    );

    expect(result).toMatchObject({
      complete: false,
      scopes: [
        {
          scope: 'machine://test/root/a/**',
          outcome: 'unavailable',
          reason: 'machine_protocol_error',
        },
        { scope: 'machine://test/root/b/**', outcome: 'complete' },
      ],
    });

    const greps = (await peer.session(0)).calls.filter(
      ({ method }) => method === 'fs.grep',
    );

    // The second scope starts with the three-file bound minus the one file
    // the failed scope already walked.
    expect(greps).toHaveLength(3);
    expect(greps[2]?.params).toMatchObject({ bounds: { files: 2 } });
  });
});

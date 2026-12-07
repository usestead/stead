import type { GrepPassage } from '@workspace/native-file-tools';
import { renderSearchText } from '@workspace/native-file-tools';
import { drizzle } from 'drizzle-orm/postgres-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type TenantRunner,
  bindOwnerRunner,
} from '../../../db/tenant-db.service';
import { ArtifactsRepository } from '../../artifacts/artifacts-repository';
import { compileToolPermissionMap } from '../../permissions/compile-permissions';
import { type ToolContext, type ToolResult } from '../../types';
import { groupGrepResults } from './grep-results';
import { finishGrepCall as rawFinishGrepCall } from './grep-artifact';
import { addGrepPassages, createPageState, type PageState } from './grep-page';

const fakeDispatchDb = drizzle.mock();

const tenantDb: TenantRunner = {
  runAs: (_userId, callback) => Promise.resolve(callback(fakeDispatchDb)),
};

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    userId: 'owner-a',
    chatId: 'chat-a',
    runId: 'run-a',
    toolCallId: 'call-a',
    ownerDb: bindOwnerRunner(tenantDb, 'owner-a'),
    artifactReadable: true,
    permissionPolicy: compileToolPermissionMap(
      { read: { allow: true } },
      'test',
    ),
    ...overrides,
    configuredCredentials: overrides.configuredCredentials ?? [],
  };
}

function successResult(
  result: ToolResult,
): Extract<ToolResult, { status: 'success' }> {
  if (result.status !== 'success') {
    throw new Error(`Expected successful grep result, received ${result.type}`);
  }

  return result;
}

async function finishGrepCall(
  state: PageState,
  callContext: ToolContext,
  limit: number,
  request: { readonly patterns?: ReadonlyArray<string> },
): Promise<Extract<ToolResult, { status: 'success' }>> {
  const result = await rawFinishGrepCall(state, callContext, limit, {
    patterns: request.patterns ?? [],
  });

  return successResult(result);
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(ArtifactsRepository.prototype, 'nextSeq').mockResolvedValue(1);
  vi.spyOn(ArtifactsRepository.prototype, 'insertArtifact').mockResolvedValue({
    id: 'artifact-a',
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  });
  vi.spyOn(ArtifactsRepository.prototype, 'insertParts').mockResolvedValue(
    undefined,
  );
});

function passage(locator: string, content: string, matches = [1]): GrepPassage {
  return { locator, content, matches };
}

describe('grep artifact result bounds', () => {
  it('returns an inline page unchanged when it fits', async () => {
    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [passage('file:///a.ts', 'needle')]);

    const result = successResult(
      await finishGrepCall(state, context({ runId: undefined }), 10, {
        patterns: [],
      }),
    );

    expect(result.results).toHaveLength(1);
    expect(result).not.toHaveProperty('artifact');
  });

  it('keeps a dangling engine cut unmarked when the artifact cannot be stored', async () => {
    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      { ...passage('file:///a.ts', 'needle'), cut: true, truncated: true },
    ]);

    const result = await finishGrepCall(
      state,
      context({ runId: undefined }),
      1,
      {},
    );

    expect(result.results).toEqual([
      expect.objectContaining({ locator: 'file:///a.ts' }),
    ]);
    expect(result).toHaveProperty('results.0.truncated', true);
    expect(result).not.toHaveProperty('results.0.cut');
  });

  it('reports files left out when an unreadable artifact is needed', async () => {
    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      passage('file:///a.ts', 'first'),
      passage('file:///b.ts', 'second'),
    ]);

    const result = await finishGrepCall(
      state,
      context({ runId: undefined }),
      1,
      {},
    );

    expect(result.leftOut).toEqual({ count: 1, of: 'files' });
    expect(result.results).toHaveLength(1);
  });
  it('returns an artifact locator and a notice when a write succeeds', async () => {
    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [passage('file:///a.ts', 'needle')]);

    const result = await finishGrepCall(state, context(), 0, {});

    expect(result.artifact).toBe('artifact://search-1');
    expect(result.truncationNotice).toContain('artifact://search-1');
    expect(result.truncationNotice).toContain('L1-');
    expect(result.truncationNotice).not.toContain(']');
  });

  it('reserves the knowledge notice line before the continuation range', async () => {
    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: true,
    });

    addGrepPassages(state.artifact, [
      passage('kb://space/a.md:1-1', '1: needle'),
    ]);

    const result = await finishGrepCall(state, context(), 0, {});

    expect(result.truncationNotice).toContain('L2-');
  });

  it('keeps the first file in the inline head up to the file limit', async () => {
    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      passage('file:///a.ts', 'first'),
      passage('file:///b.ts', 'second'),
    ]);

    const result = await finishGrepCall(state, context(), 1, {});

    expect(result).toHaveProperty('results.0.locator', 'file:///a.ts');
  });
  it('counts later passages of a single run as results left out', async () => {
    const state = createPageState({
      maxBytes: 40_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      passage('file:///a.ts:1-1', 'a'.repeat(8000)),
      passage('file:///a.ts:2-2', 'b'.repeat(8000)),
      passage('file:///a.ts:3-3', 'c'.repeat(8000)),
    ]);

    const result = await finishGrepCall(
      state,
      context({ runId: undefined }),
      1,
      {},
    );

    expect(result.leftOut).toEqual({ count: 2, of: 'results' });
  });
  it('counts source lines left out of a cut first passage', async () => {
    const state = createPageState({
      maxBytes: 50_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      passage(
        'file:///a.ts:1-3000',
        Array.from({ length: 3000 }, () => 'x'.repeat(10)).join('\n'),
        Array.from({ length: 3000 }, (_, index) => index + 1),
      ),
    ]);

    const result = await finishGrepCall(
      state,
      context({ runId: undefined }),
      1,
      {},
    );

    expect(result).toHaveProperty('results.0.locator', 'file:///a.ts:L1-1357');
    expect(result).toHaveProperty(
      'results.0.content',
      Array.from({ length: 1357 }, () => 'x'.repeat(10)).join('\n'),
    );
    expect(result).toHaveProperty(
      'results.0.matches',
      Array.from({ length: 1357 }, (_, index) => index + 1),
    );
    expect(result.leftOut).toHaveProperty('count', 1643);
    expect(result.leftOut).toHaveProperty('of', 'lines');
  });
  it('honors a zero-file inline limit in the stored artifact result', async () => {
    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [passage('file:///a.ts', 'needle')]);

    const result = await finishGrepCall(state, context(), 0, {});

    expect(result.results).toHaveLength(0);
    expect(result.artifact).toBe('artifact://search-1');
  });
  it('continues after the lines held by an inline passage', async () => {
    const state = createPageState({
      maxBytes: 50_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      passage('file:///a.ts:1-1', 'first'),
      passage('file:///a.ts:2-2', 'x'.repeat(16_000)),
    ]);

    const result = await finishGrepCall(state, context(), 1, {});

    expect(result.results).toHaveLength(1);
    expect(result.truncationNotice).toContain(':L3-');
  });
  it('marks a cut inline passage when its rest is stored', async () => {
    const state = createPageState({
      maxBytes: 50_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      passage(
        'file:///a.ts:1-3000',
        Array.from({ length: 3000 }, () => 'x'.repeat(10)).join('\n'),
        Array.from({ length: 3000 }, (_, index) => index + 1),
      ),
    ]);

    const result = await finishGrepCall(state, context(), 1, {});

    expect(result).toHaveProperty('results.0.cut', true);
    expect(result).toHaveProperty('results.0.locator', 'file:///a.ts:L1-1168');
    expect(result.truncationNotice).toContain(':L');
  });

  it('keeps Chat locator headers when cutting a passage to the inline bound', async () => {
    const state = createPageState({
      maxBytes: 50_000,
      mayCarryKnowledge: false,
    });

    const chatPassage: GrepPassage = {
      locator: 'chat://chat-a/1:L1-3',
      content: [
        'E2E_EPISODIC_FIRST_LINE'.padEnd(6000, 'x'),
        'Owner evidence E2E_EPISODIC_SOURCE_MARKER: the deployment decision is preserved.'.padEnd(
          6000,
          'x',
        ),
        'E2E_EPISODIC_CONTINUATION_LINE_3'.padEnd(6000, 'x'),
      ].join('\n'),
      matches: [2],
      item: { locator: 'chat://chat-a', kind: 'chat' },
      header: {
        role: 'user',
        timestamp: '2026-12-07T12:00:00.000Z',
      },
    };

    addGrepPassages(state.artifact, [chatPassage]);

    const result = await finishGrepCall(
      state,
      context({ runId: undefined }),
      10,
      {},
    );

    const modelText = renderSearchText(groupGrepResults(result));

    expect(result).toHaveProperty('results.0.locator', 'chat://chat-a/1:L1-2');
    expect(result).toHaveProperty('results.0.item', {
      locator: 'chat://chat-a',
      kind: 'chat',
    });
    expect(result).toHaveProperty('results.0.header', {
      role: 'user',
      timestamp: '2026-12-07T12:00:00.000Z',
    });
    expect(modelText).toContain(
      '@ chat://chat-a/1:L1-2 user 2026-12-07T12:00:00.000Z',
    );
  });
  it('protects Chat item metadata before returning the inline result', async () => {
    const secret = 'decision-key-fixture';
    const protect = (text: string) => text.replaceAll(secret, '[protected]');

    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      {
        locator: `chat://${secret}/1:L1`,
        content: 'message',
        matches: [1],
        item: {
          locator: `chat://${secret}`,
          kind: 'chat',
          title: `Title ${secret}`,
        },
        header: {
          role: `role-${secret}`,
          timestamp: `time-${secret}`,
        },
      },
    ]);

    const result = await rawFinishGrepCall(
      state,
      context({
        searchBounds: {
          maxFilesExamined: null,
          maxEntriesListed: null,
          maxBytesRead: null,
          maxFileBytes: null,
          rerank: { model: 'rank-model' },
        },
        decisions: {
          judgeCandidates: () =>
            Promise.reject(new Error('ranking is not requested')),
          presentationProtector: () => Promise.resolve(protect),
        },
      }),
      10,
      { patterns: [] },
    );

    const text = JSON.stringify(successResult(result));

    expect(text).not.toContain(secret);
    expect(text).toContain('[protected]');
  });

  it('stores Chat-aware search text with title, message header, and notice', async () => {
    const insertParts = vi.spyOn(ArtifactsRepository.prototype, 'insertParts');

    const state = createPageState({
      maxBytes: 10_000,
      mayCarryKnowledge: false,
    });

    addGrepPassages(state.artifact, [
      {
        locator: 'chat://chat-a/1:L1',
        content: 'Owner message',
        matches: [1],
        item: {
          locator: 'chat://chat-a',
          kind: 'chat',
          title: 'Endesa tariffs',
        },
        header: {
          role: 'user',
          timestamp: '2026-12-07T12:00:00.000Z',
        },
      },
    ]);

    await rawFinishGrepCall(state, context(), 0, {
      patterns: [],
      toolName: 'search',
    });

    const part = insertParts.mock.calls[0]?.[1][0];
    const text = part?.content.toString('utf8');

    expect(text).toContain('## chat://chat-a — Endesa tariffs');
    expect(text).toContain(
      '@ chat://chat-a/1:L1 user 2026-12-07T12:00:00.000Z',
    );
    expect(text).toContain('notice:');
    expect(text).toContain('Owner message');
  });
});

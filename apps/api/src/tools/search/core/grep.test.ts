import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  KnowledgeFilesystemAdapter,
  type KnowledgeFilesystemBinding,
} from '../../../knowledge/knowledge-filesystem';
import { KNOWLEDGE_CONTENT_NOTICE } from '../../../knowledge/knowledge-content-notice';
import { type SearchBoundsConfig } from '../../../instance-config/stead-config';
import { MachineConnector } from '../../../machines/machine-connector.service';
import {
  TOOL_PROMPT_IDS,
  loadPackagedToolDescription,
} from '../../../prompts/tool-descriptions';
import {
  type SkillCatalogEntry,
  type SkillCatalogPort,
} from '../../../skills/skill-catalog';
import { isRecord, isString } from '@workspace/runtime-safety';
import {
  grepFileLocator,
  grepWarningsUnits,
  measureGrepRendering,
} from '@workspace/native-file-tools';
import { type ToolResult } from '../../types';
import { type KnowledgeToolResolver, type ToolContext } from '../../types';
import { searchInputSchema, searchTool } from '../../search-tool';
import { pageFixedReserve } from '../../search';
import { nativeReadTool } from '../../native-files';
import { compileToolPermissionMap } from '../../permissions/compile-permissions';
import { type ToolPermissionMap } from '../../permissions/types';
import { toolRegistry } from '../../registry';
import { type DerivedDecision } from '../../permissions/derived-decision';
import { bindOwnerRunner } from '../../../db/tenant-db.service';

const SPACE_A = '11111111-1111-4111-8111-111111111111';
const SPACE_B = '22222222-2222-4222-8222-222222222222';

const PERMISSIVE: ToolPermissionMap = {
  search: { allow: true },
  read: { allow: true },
};

type SpaceFixture = {
  readonly binding: KnowledgeFilesystemBinding;
  readonly directory: string;
};

async function temporaryRoot(): Promise<string> {
  return realpath(await mkdtemp(path.join(tmpdir(), 'stead-grep-')));
}

async function spaceFixture(
  root: string,
  id: string,
  files: Readonly<Record<string, string>>,
): Promise<SpaceFixture> {
  const directory = path.join(root, id);
  await mkdir(directory, { recursive: true });

  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(directory, ...relative.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }

  return { binding: { id, name: id, root, directory }, directory };
}

function lineNumbered(...lines: ReadonlyArray<string>): string {
  return lines.map((line) => `${line}\n`).join('');
}

function knowledgeResolver(
  bindings: ReadonlyMap<string, KnowledgeFilesystemBinding>,
  order: ReadonlyArray<string> = [...bindings.keys()],
): KnowledgeToolResolver {
  return {
    listForOwnerPage: () =>
      Promise.resolve({
        spaces: order.map((id) => ({
          id,
          name: id,
          createdAt: new Date(0),
        })),
      }),
    resolveBindingForOwnerById: (_owner, id) =>
      Promise.resolve(bindings.get(id)),
    createAdapter: (binding: KnowledgeFilesystemBinding) =>
      new KnowledgeFilesystemAdapter(binding),
  };
}

function catalogOf(
  entries: ReadonlyArray<SkillCatalogEntry>,
): SkillCatalogPort {
  return {
    getSnapshot: () => ({
      available: true,
      directories: [],
      entries,
      diagnostics: [],
    }),
  };
}

function packageEntry(
  name: string,
  skillDirectory: string,
  proactive = true,
): SkillCatalogEntry {
  return {
    name,
    description: null,
    proactive,
    sourceDirectory: path.dirname(skillDirectory),
    skillDirectory,
    available: true,
    diagnostics: [],
  };
}

type ContextOptions = {
  readonly resolver?: KnowledgeToolResolver;
  readonly catalog?: SkillCatalogPort;
  readonly map?: ToolPermissionMap;
  readonly selection?: ReadonlySet<string>;
  readonly onDerivedDecision?: (decision: DerivedDecision) => void;
  /** Operator `tools.search` bounds; absent means every bound is unset. */
  readonly searchBounds?: SearchBoundsConfig;
};

function contextOf(options: ContextOptions = {}): ToolContext {
  return {
    configuredCredentials: [],
    userId: 'owner-a',
    chatId: 'chat-a',
    permissionPolicy: compileToolPermissionMap(
      options.map ?? PERMISSIVE,
      'test',
    ),
    ownerDb: bindOwnerRunner(
      {
        runAs: () =>
          Promise.reject(new Error('grep never opens a tenant transaction')),
      },
      'owner-a',
    ),
    knowledgeResolver: options.resolver,
    skillCatalog: options.catalog,
    skillSelection: options.selection,
    onDerivedDecision: options.onDerivedDecision,
    searchBounds: options.searchBounds,
  };
}

/** A successful result as an open record, so a field assertion stays checked. */
function success(result: ToolResult) {
  if (result.status !== 'success') {
    throw new Error(`expected success, received ${result.type}`);
  }

  return result;
}

/** The result's passage list, as values this file still has to check. */
function resultList(result: ToolResult): ReadonlyArray<unknown> {
  const items = success(result).results;

  if (!Array.isArray(items)) return [];

  return items.flatMap((item) => {
    if (!isRecord(item) || !Array.isArray(item.passages)) return [];

    // SAFETY: Array.isArray above checked the corpus-item passage list.
    return item.passages as ReadonlyArray<unknown>;
  });
}

function locatorsOf(result: ToolResult): ReadonlyArray<string> {
  return resultList(result).map((passage) => {
    if (!isRecord(passage) || !isString(passage.locator)) {
      throw new Error('a passage carries a locator');
    }

    return passage.locator;
  });
}

function passageOf(result: ToolResult, index: number) {
  const passage = resultList(result)[index];

  if (
    !isRecord(passage) ||
    !isString(passage.locator) ||
    !isString(passage.content) ||
    !Array.isArray(passage.matches)
  ) {
    throw new Error('the passage is well formed');
  }

  return {
    locator: passage.locator,
    content: passage.content,
    matches: passage.matches,
  };
}

function warningsOf(result: ToolResult): ReadonlyArray<unknown> {
  const warnings = success(result).warnings;

  return Array.isArray(warnings) ? warnings : [];
}

function run(context: ToolContext, args: unknown) {
  const parsed = searchInputSchema.safeParse(args);

  if (!parsed.success) throw new Error('the fixture arguments must parse');

  return searchTool.execute(context, parsed.data);
}

function runSearch(context: ToolContext, args: unknown) {
  const parsed = searchInputSchema.safeParse(args);

  if (!parsed.success) throw new Error('the fixture arguments must parse');

  return searchTool.execute(context, parsed.data);
}

async function withRoot<T>(callback: (root: string) => Promise<T>): Promise<T> {
  const root = await temporaryRoot();

  try {
    return await callback(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('registration', () => {
  it('registers search as read-only and retires grep', () => {
    expect(toolRegistry().get('grep')).toBeUndefined();
    expect(toolRegistry().get('search')).toBe(searchTool);
    expect(searchTool.classification).toBe('read_only');
    expect(searchTool.description).toBe(loadPackagedToolDescription('search'));
    expect(TOOL_PROMPT_IDS).not.toContain('grep');
  });

  it.each([
    ['an unknown key', { patterns: ['x'], include: '*.ts' }],
    ['nine patterns', { patterns: Array.from({ length: 9 }, () => 'x') }],
    ['no pattern', { patterns: [] }],
    ['an empty pattern', { patterns: [''] }],
    [
      'seventeen scopes',
      {
        patterns: ['x'],
        scopes: Array.from({ length: 17 }, (_, i) => `skill://p${i}`),
      },
    ],
    ['a limit above twenty', { patterns: ['x'], limit: 21 }],
    ['a cursor', { patterns: ['x'], cursor: 'abc' }],
  ])('refuses %s', (_case, args) => {
    expect(searchInputSchema.safeParse(args).success).toBe(false);
  });

  it('accepts the minimal call', () => {
    expect(searchInputSchema.safeParse({ patterns: ['x'] }).success).toBe(true);
  });
});

describe('pattern compilation', () => {
  it('refuses a backreference with the engine message and the index', async () => {
    const result = await run(contextOf(), {
      patterns: ['needle', String.raw`(a)\1`],
      scopes: ['skill://'],
    });

    expect(result).toMatchObject({ status: 'error', type: 'invalid_pattern' });
    expect('message' in result ? result.message : '').toMatch(/^Pattern 1: /);
  });

  it('refuses a pattern over the 512-byte input bound before scope admission', () => {
    expect(
      searchInputSchema.safeParse({
        patterns: ['é'.repeat(300)],
        scopes: ['skill://'],
      }).success,
    ).toBe(false);
  });

  it('keeps metacharacters in literal mode', async () => {
    await withRoot(async (root) => {
      const pkg = path.join(root, 'pkg');
      await mkdir(pkg);
      await writeFile(
        path.join(pkg, 'SKILL.md'),
        lineNumbered('axb(', 'filler', 'a.b('),
      );

      const result = await run(
        contextOf({ catalog: catalogOf([packageEntry('pdf', pkg)]) }),
        { patterns: ['a.b('], literal: true, scopes: ['skill://pdf'] },
      );

      expect(result).toMatchObject({ status: 'success', complete: true });
      const passage = passageOf(result, 0);
      expect(passage.content).toContain('a.b(');
      expect(passage.content).not.toContain('axb(');
    });
  });
});

describe('scope refusals', () => {
  it.each([
    ['a web scope', 'https://example.test/docs'],
    ['a media scope', `media://${SPACE_A}`],
    ['a remote file alias', 'file://nas/share'],
    ['an unknown scheme', 'ftp://host/path'],
    [`a glob in the Space identifier`, 'kb://*/notes'],
    ['a colon in a skill scope', 'skill://pdf:3'],
    ['an unsupported glob operator', `kb://${SPACE_A}/notes/{a,b}`],
  ])('refuses %s as invalid_path', async (_case, scope) => {
    const result = await run(contextOf(), { patterns: ['x'], scopes: [scope] });
    expect(result).toMatchObject({ status: 'error', type: 'invalid_path' });
  });

  it('refuses an omitted scope with no Workspace and names only scope kinds', async () => {
    const result = await run(
      contextOf({
        resolver: knowledgeResolver(new Map()),
        catalog: catalogOf([]),
      }),
      { patterns: ['x'] },
    );

    expect(result).toMatchObject({ status: 'error', type: 'invalid_input' });
    const message = 'message' in result ? result.message : '';
    expect(message).toContain('kb://');
    expect(message).toContain('skill://');
    expect(message).not.toContain(SPACE_A);
  });

  it('reports a host scope with no current Machine as unavailable', async () => {
    const result = await run(contextOf(), {
      patterns: ['x'],
      scopes: ['/srv/data/**'],
    });

    expect(result).toMatchObject({
      status: 'success',
      complete: false,
      scopes: [
        {
          scope: '/srv/data/**',
          outcome: 'unavailable',
          reason: 'machine_unavailable',
        },
      ],
    });
  });
});

describe('Knowledge scopes', () => {
  it('visits a bare scope in byte order of the Space identifier', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'notes/a.md': lineNumbered('needle in a'),
      });

      const b = await spaceFixture(root, SPACE_B, {
        'notes/b.md': lineNumbered('needle in b'),
      });

      const result = await run(
        contextOf({
          resolver: knowledgeResolver(
            new Map([
              [SPACE_A, a.binding],
              [SPACE_B, b.binding],
            ]),
            [SPACE_B, SPACE_A],
          ),
        }),
        { patterns: ['needle'], scopes: ['kb://'] },
      );

      expect(result).toMatchObject({ status: 'success', complete: true });
      expect(locatorsOf(result)).toEqual([
        `kb://${SPACE_A}/notes/a.md:L1-1`,
        `kb://${SPACE_B}/notes/b.md:L1-1`,
      ]);
    });
  });

  it('keeps healthy bare Knowledge scopes when one Space is removed', async () => {
    await withRoot(async (root) => {
      const broken = await spaceFixture(root, SPACE_A, {});

      const healthy = await spaceFixture(root, SPACE_B, {
        'notes/b.md': lineNumbered('needle in healthy Space'),
      });

      await rm(broken.directory, { recursive: true, force: true });

      const result = await runSearch(
        contextOf({
          resolver: knowledgeResolver(
            new Map([
              [SPACE_A, broken.binding],
              [SPACE_B, healthy.binding],
            ]),
          ),
        }),
        { patterns: ['needle'], scopes: ['kb://'] },
      );

      expect(result).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [
          {
            scope: 'kb://',
            outcome: 'unavailable',
            reason: 'knowledge_space_unavailable',
          },
        ],
      });
      expect(locatorsOf(result)).toEqual([`kb://${SPACE_B}/notes/b.md:L1-1`]);
    });
  });

  it('keeps unavailable bare Knowledge outcome when its walk stops', async () => {
    await withRoot(async (root) => {
      const broken = await spaceFixture(root, SPACE_A, {});

      const healthy = await spaceFixture(root, SPACE_B, {
        'notes/a.md': lineNumbered('needle in healthy Space'),
        'notes/b.md': lineNumbered('another file'),
      });

      await rm(broken.directory, { recursive: true, force: true });

      const search = await runSearch(
        contextOf({
          resolver: knowledgeResolver(
            new Map([
              [SPACE_A, broken.binding],
              [SPACE_B, healthy.binding],
            ]),
          ),
          searchBounds: {
            maxFilesExamined: 1,
            maxEntriesListed: null,
            maxBytesRead: null,
            maxFileBytes: null,
          },
        }),
        { patterns: ['needle'], scopes: ['kb://'] },
      );

      expect(search).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [
          {
            scope: 'kb://',
            outcome: 'unavailable',
            reason: 'knowledge_space_unavailable',
          },
        ],
      });
      expect(warningsOf(search)).toEqual([{ kind: 'file_bound', count: 1 }]);
      expect(locatorsOf(search)).toEqual([`kb://${SPACE_B}/notes/a.md:L1-1`]);
    });
  });

  it('reports when no Knowledge Space is configured', async () => {
    const result = await runSearch(
      contextOf({ resolver: knowledgeResolver(new Map()) }),
      { patterns: ['x'], scopes: ['kb://'] },
    );

    expect(result).toMatchObject({
      status: 'success',
      complete: false,
      scopes: [
        {
          scope: 'kb://',
          outcome: 'unavailable',
          reason: 'knowledge_space_not_configured',
        },
      ],
    });
  });

  it('reports an unavailable Knowledge resolver as a scope outcome', async () => {
    const result = await runSearch(contextOf(), {
      patterns: ['x'],
      scopes: [`kb://${SPACE_A}/notes`],
    });

    expect(result).toMatchObject({
      status: 'success',
      complete: false,
      scopes: [
        {
          scope: `kb://${SPACE_A}/notes`,
          outcome: 'unavailable',
          reason: 'knowledge_space_unavailable',
        },
      ],
    });
  });

  it("reports another owner's Space as not found without probing it", async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, { 'a.md': 'needle' });

      const result = await run(
        contextOf({
          resolver: knowledgeResolver(new Map([[SPACE_A, a.binding]])),
        }),
        { patterns: ['needle'], scopes: [`kb://${SPACE_B}/a.md`] },
      );

      expect(result).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [
          {
            scope: `kb://${SPACE_B}/a.md`,
            outcome: 'unavailable',
            reason: 'knowledge_space_not_found',
          },
        ],
      });
    });
  });

  it('returns a hit whose locator reads the same window', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'notes/a.md': lineNumbered('one', 'two', 'three', 'four', 'five'),
      });

      const resolver = knowledgeResolver(new Map([[SPACE_A, a.binding]]));

      const grep = await run(contextOf({ resolver }), {
        patterns: ['four'],
        scopes: [`kb://${SPACE_A}/notes`],
      });

      expect(grep).toMatchObject({ status: 'success' });
      const passage = passageOf(grep, 0);
      expect(passage.locator).toBe(`kb://${SPACE_A}/notes/a.md:L3-5`);
      expect(passage.matches).toEqual([4]);

      const read = await nativeReadTool.execute(contextOf({ resolver }), {
        path: passage.locator,
      });

      expect(read).toMatchObject({ status: 'success' });
      // The window carries one context line on each side of the hit.
      expect('shownRange' in read ? read.shownRange : undefined).toEqual({
        startLine: 2,
        endLine: 5,
      });
      expect('content' in read ? read.content : '').toContain('four');
    });
  });

  it('emits the canonical locator, which an encoded scope searches as one file', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'notes/a*.md': lineNumbered('one', 'two', 'needle', 'four'),
      });

      const resolver = knowledgeResolver(new Map([[SPACE_A, a.binding]]));

      const first = await run(contextOf({ resolver }), {
        patterns: ['needle'],
        scopes: [`kb://${SPACE_A}/notes`],
      });

      const hit = passageOf(first, 0).locator;
      // The scheme's formatter encodes no glob character: `*` stays as written.
      expect(hit).toBe(`kb://${SPACE_A}/notes/a*.md:L2-4`);

      const second = await run(contextOf({ resolver }), {
        patterns: ['needle'],
        scopes: [`kb://${SPACE_A}/notes/a%2A.md`],
      });

      expect(locatorsOf(second)).toEqual([`kb://${SPACE_A}/notes/a*.md:L2-4`]);
    });
  });

  it('treats a refused exact path as missing and hides it from the walk', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'secret.md': lineNumbered('needle'),
        'notes/.env': lineNumbered('needle'),
        'notes/a.md': lineNumbered('needle'),
      });

      const map: ToolPermissionMap = {
        search: { allow: true },
        read: {
          allow: true,
          reject: [{ field: 'path', regex: '\\.env$|secret\\.md$' }],
        },
      };

      const resolver = knowledgeResolver(new Map([[SPACE_A, a.binding]]));

      const exact = await run(contextOf({ resolver, map }), {
        patterns: ['needle'],
        scopes: [`kb://${SPACE_A}/secret.md`],
      });

      const missing = await run(contextOf({ resolver, map }), {
        patterns: ['needle'],
        scopes: [`kb://${SPACE_A}/absent.md`],
      });

      expect(resultList(exact)).toEqual(resultList(missing));
      expect(exact).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [
          {
            scope: `kb://${SPACE_A}/secret.md`,
            outcome: 'unavailable',
            reason: 'not_found',
          },
        ],
      });

      const walk = await run(contextOf({ resolver, map }), {
        patterns: ['needle'],
        scopes: [`kb://${SPACE_A}/notes`],
      });

      expect(walk).toMatchObject({ status: 'success', complete: true });
      expect(locatorsOf(walk)).toEqual([`kb://${SPACE_A}/notes/a.md:L1-1`]);
      expect(walk).not.toHaveProperty('readRefused');
    });
  });

  it('hides an existing exact Search path when read admission refuses it', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'secret.md': lineNumbered('needle'),
      });

      const resolver = knowledgeResolver(new Map([[SPACE_A, a.binding]]));

      const scope = `kb://${SPACE_A}/secret.md`;

      const refusedMap: ToolPermissionMap = {
        search: { allow: true },
        read: {
          allow: true,
          reject: [{ field: 'path', regex: 'secret\\.md$' }],
        },
      };

      const refused = await runSearch(
        contextOf({ resolver, map: refusedMap }),
        { patterns: ['needle'], scopes: [scope] },
      );

      expect(refused).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [{ scope, outcome: 'unavailable', reason: 'not_found' }],
      });

      const allowed = await runSearch(contextOf({ resolver }), {
        patterns: ['needle'],
        scopes: [scope],
      });

      expect(allowed).toMatchObject({
        status: 'success',
        complete: true,
        scopes: [{ scope, outcome: 'complete' }],
      });
      expect(allowed).not.toEqual(refused);
    });
  });

  it('keeps Knowledge passages when Machine scopes are unavailable', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'notes/a.md': lineNumbered('needle in knowledge'),
      });

      const resolver = knowledgeResolver(new Map([[SPACE_A, a.binding]]));

      const args = {
        patterns: ['needle'],
        scopes: [
          'machine://sleeping/srv/repo',
          '/srv/repo',
          `kb://${SPACE_A}/notes`,
        ],
      };

      const result = await runSearch(contextOf({ resolver }), args);
      expect(result).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [
          {
            scope: 'machine://sleeping/srv/repo',
            outcome: 'unavailable',
            reason: 'machine_unavailable',
          },
          {
            scope: '/srv/repo',
            outcome: 'unavailable',
            reason: 'machine_unavailable',
          },
          { scope: `kb://${SPACE_A}/notes`, outcome: 'complete' },
        ],
      });
      expect(locatorsOf(result)).toEqual([`kb://${SPACE_A}/notes/a.md:L1-1`]);
    });
  });

  it('records the refused file count in the audit only', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'notes/.env': lineNumbered('needle'),
        'notes/a.md': lineNumbered('needle'),
      });

      const derived: Array<DerivedDecision> = [];

      const result = await run(
        contextOf({
          resolver: knowledgeResolver(new Map([[SPACE_A, a.binding]])),
          map: {
            search: { allow: true },
            read: {
              allow: true,
              reject: [{ field: 'path', regex: '\\.env$' }],
            },
          },
          onDerivedDecision: (decision) => derived.push(decision),
        }),
        { patterns: ['needle'], scopes: [`kb://${SPACE_A}/notes`] },
      );

      expect(result).toMatchObject({ status: 'success' });
      expect(result).not.toHaveProperty('readRefused');
      expect(derived).toHaveLength(1);
      expect(derived[0]).toMatchObject({ kind: 'grep-file', count: 1 });
    });
  });

  it('records the refusal an exact-path scope ended with', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'secret.md': lineNumbered('needle'),
      });

      const derived: Array<DerivedDecision> = [];

      const result = await run(
        contextOf({
          resolver: knowledgeResolver(new Map([[SPACE_A, a.binding]])),
          map: {
            search: { allow: true },
            read: {
              allow: true,
              reject: [{ field: 'path', regex: 'secret\\.md$' }],
            },
          },
          onDerivedDecision: (decision) => derived.push(decision),
        }),
        { patterns: ['needle'], scopes: [`kb://${SPACE_A}/secret.md`] },
      );

      expect(result).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [
          {
            scope: `kb://${SPACE_A}/secret.md`,
            outcome: 'unavailable',
            reason: 'not_found',
          },
        ],
      });
      expect(derived).toHaveLength(1);
      expect(derived[0]).toMatchObject({ kind: 'grep-file', count: 1 });
    });
  });

  it('carries the Knowledge notice only when the page holds a kb:// passage', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'note.md': lineNumbered('needle'),
      });

      const pkg = path.join(root, 'pdf');
      await mkdir(pkg);
      await writeFile(path.join(pkg, 'SKILL.md'), lineNumbered('needle'));

      const knowledge = await run(
        contextOf({
          resolver: knowledgeResolver(new Map([[SPACE_A, a.binding]])),
        }),
        { patterns: ['needle'], scopes: [`kb://${SPACE_A}`] },
      );

      expect(success(knowledge).notice).toBe(KNOWLEDGE_CONTENT_NOTICE);

      const skill = await run(
        contextOf({ catalog: catalogOf([packageEntry('pdf', pkg)]) }),
        { patterns: ['needle'], scopes: ['skill://pdf'] },
      );

      expect(success(skill)).not.toHaveProperty('notice');
    });
  });
});

describe('skill scopes', () => {
  it('searches no package when no source exists', async () => {
    const result = await run(contextOf(), {
      patterns: ['x'],
      scopes: ['skill://'],
    });

    expect(result).toMatchObject({
      status: 'success',
      results: [],
      complete: true,
    });
  });

  it('follows a link and counts a loop without entering it', async () => {
    await withRoot(async (root) => {
      const pkg = path.join(root, 'pdf');
      await mkdir(pkg);
      await writeFile(path.join(pkg, 'SKILL.md'), lineNumbered('needle body'));
      await writeFile(path.join(pkg, 'zzz.md'), lineNumbered('needle last'));
      const outside = path.join(root, 'outside');
      await mkdir(outside);
      await writeFile(path.join(outside, 'far.md'), lineNumbered('needle far'));
      await symlink(outside, path.join(pkg, 'far-link'));
      await symlink(pkg, path.join(pkg, 'loop'));

      const result = await run(
        contextOf({ catalog: catalogOf([packageEntry('pdf', pkg)]) }),
        { patterns: ['needle'], scopes: ['skill://pdf'] },
      );

      expect(result).toMatchObject({ status: 'success', complete: true });
      expect(locatorsOf(result)).toEqual([
        'skill://pdf/SKILL.md:L1-1',
        'skill://pdf/far-link/far.md:L1-1',
        'skill://pdf/zzz.md:L1-1',
      ]);
      expect(warningsOf(result)).toContainEqual({ kind: 'link', count: 1 });
    });
  });

  it('names a missing package and skips an unselected manual-only one', async () => {
    await withRoot(async (root) => {
      const manual = path.join(root, 'manual');
      await mkdir(manual);
      await writeFile(path.join(manual, 'SKILL.md'), lineNumbered('needle'));
      const catalog = catalogOf([packageEntry('manual', manual, false)]);

      expect(
        await run(contextOf({ catalog }), {
          patterns: ['needle'],
          scopes: ['skill://absent'],
        }),
      ).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [
          {
            scope: 'skill://absent',
            outcome: 'unavailable',
            reason: 'not_found',
          },
        ],
      });

      const bare = await run(contextOf({ catalog }), {
        patterns: ['needle'],
        scopes: ['skill://'],
      });

      expect(bare).toMatchObject({
        status: 'success',
        results: [],
        complete: true,
      });

      const selected = await run(
        contextOf({ catalog, selection: new Set(['manual']) }),
        { patterns: ['needle'], scopes: ['skill://'] },
      );

      expect(locatorsOf(selected)).toEqual(['skill://manual/SKILL.md:L1-1']);
    });
  });
});

describe('one walk per call', () => {
  it('reserves the notice and grows the warnings line with its counts', () => {
    // The fixed part holds the Knowledge notice and the two newlines that
    // separate the page's own lines from the passages. The warnings line is
    // not part of it: it grows as counts arrive (design D7), because an
    // unbounded walk has no largest count to reserve in advance.
    const notice = measureGrepRendering({
      results: [],
      complete: true,
      notice: KNOWLEDGE_CONTENT_NOTICE,
    });

    expect(pageFixedReserve()).toBe(notice + 2);
    expect(grepWarningsUnits(new Map([['binary', 1]]))).toBe(
      grepWarningsUnits(new Map([['binary', 999_999]])) - 5,
    );
  });

  it('holds every passage of a walk that fills an engine page', async () => {
    await withRoot(async (root) => {
      // Each note gives fourteen passages, so the engine's own 15,000-unit
      // page fills long before the walk ends; the call keeps walking its
      // internal pages and the result holds them all.
      const matched = `${'x'.repeat(480)}needle`;
      const lines: Array<string> = [];

      for (let index = 0; index < 14; index += 1)
        lines.push('ctx', 'ctx', 'ctx', matched);

      const a = await spaceFixture(
        root,
        SPACE_A,
        Object.fromEntries(
          Array.from({ length: 24 }, (_, index) => [
            `note-${String(index).padStart(2, '0')}.md`,
            lineNumbered(...lines),
          ]),
        ),
      );

      const context = contextOf({
        resolver: knowledgeResolver(new Map([[SPACE_A, a.binding]])),
      });

      const result = await run(context, {
        patterns: ['needle'],
        scopes: [`kb://${SPACE_A}`],
      });

      // The inline part keeps the head of the walk; the left-out count names
      // the files the walk still reached, so every one of the 24 is accounted
      // for even though this Run cannot read an artifact.
      expect(measureGrepRendering(result)).toBeLessThanOrEqual(15_000);
      expect(success(result).complete).toBe(true);
      expect(result).not.toHaveProperty('cursor');

      const files = new Set(
        locatorsOf(result).map((locator) => grepFileLocator(locator)),
      );

      expect(success(result).leftOut).toMatchObject({
        of: 'files',
        count: 24 - files.size,
      });
    });
  });

  it('never walks a scope twice when an engine page fills near the budget', async () => {
    await withRoot(async (root) => {
      // The engine page fills only after the walk examined every missing file,
      // so a call that restarted its walk is visible as more than 5,000 reads.
      const space = path.join(root, SPACE_A);
      await mkdir(space, { recursive: true });

      const misses = Array.from(
        { length: 4900 },
        (_, index) => `f${String(index).padStart(4, '0')}.md`,
      );

      await Promise.all(
        misses.map((name) => writeFile(path.join(space, name), 'miss\n')),
      );
      const matched = `${'x'.repeat(480)}needle`;
      const lines: Array<string> = [];

      for (let index = 0; index < 20; index += 1)
        lines.push('ctx', matched, 'ctx', 'ctx');

      for (let index = 0; index < 6; index += 1)
        await writeFile(
          path.join(space, `note-${String(index)}.md`),
          lineNumbered(...lines),
        );

      const reads = vi.spyOn(KnowledgeFilesystemAdapter.prototype, 'openWalk');

      try {
        const result = await run(
          contextOf({
            resolver: knowledgeResolver(
              new Map([
                [
                  SPACE_A,
                  { id: SPACE_A, name: SPACE_A, root, directory: space },
                ],
              ]),
            ),
            searchBounds: {
              maxFilesExamined: 5000,
              maxEntriesListed: null,
              maxBytesRead: null,
              maxFileBytes: null,
            },
          }),
          { patterns: ['needle'], scopes: [`kb://${SPACE_A}`] },
        );

        expect(result).toMatchObject({ status: 'success', complete: true });
        expect(reads.mock.calls.length).toBeLessThanOrEqual(5000);

        // Six notes give the walk 120 passages; the head keeps what it can
        // and the left-out count names the files it did not hold.
        const files = new Set(
          locatorsOf(result).map((locator) => grepFileLocator(locator)),
        );

        expect(success(result).leftOut).toMatchObject({
          of: 'files',
          count: 6 - files.size,
        });
      } finally {
        reads.mockRestore();
      }
    });
    // The fixture creates and walks about 5,000 files, which is the configured
    // file bound it proves; the engine pages inside that one walk.
  }, 30_000);

  it('takes the deadline before scope resolution spends the walk time', async () => {
    await withRoot(async (root) => {
      const space = await spaceFixture(root, SPACE_A, {
        'a.md': lineNumbered('needle'),
      });

      const resolver: KnowledgeToolResolver = {
        ...knowledgeResolver(new Map([[SPACE_A, space.binding]])),
        // Resolving the scope spends the whole 108-second walk. A deadline
        // taken after resolution would leave a fresh one and find the needle.
        resolveBindingForOwnerById: (owner, id) => {
          vi.setSystemTime(109_000);

          return knowledgeResolver(
            new Map([[SPACE_A, space.binding]]),
          ).resolveBindingForOwnerById(owner, id);
        },
      };

      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(0);

      try {
        const result = await run(contextOf({ resolver }), {
          patterns: ['needle'],
          scopes: [`kb://${SPACE_A}`],
        });

        expect(result).toMatchObject({ status: 'success', results: [] });
        expect(warningsOf(result)).toEqual([{ kind: 'deadline', count: 1 }]);
        expect(success(result).complete).toBe(false);
        expect(result).not.toHaveProperty('cursor');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('walks every expanded bare kb:// scope in one call', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'note.md': lineNumbered('needle'),
      });

      const b = await spaceFixture(root, SPACE_B, {
        'note.md': lineNumbered('needle'),
      });

      const context = contextOf({
        resolver: knowledgeResolver(
          new Map([
            [SPACE_A, a.binding],
            [SPACE_B, b.binding],
          ]),
        ),
      });

      const result = await run(context, {
        patterns: ['needle'],
        scopes: ['kb://'],
      });

      // Each expanded Space is its own scope, and one call walks them all.
      expect(locatorsOf(result)).toEqual([
        `kb://${SPACE_A}/note.md:L1-1`,
        `kb://${SPACE_B}/note.md:L1-1`,
      ]);
      expect(success(result).complete).toBe(true);
    });
  });

  it('walks every expanded bare skill:// scope in one call', async () => {
    await withRoot(async (root) => {
      for (const name of ['alpha', 'pdf']) {
        const directory = path.join(root, name);
        await mkdir(directory);
        await writeFile(
          path.join(directory, 'SKILL.md'),
          lineNumbered('needle'),
        );
      }

      const context = contextOf({
        catalog: catalogOf([
          packageEntry('pdf', path.join(root, 'pdf')),
          packageEntry('alpha', path.join(root, 'alpha')),
        ]),
      });

      const result = await run(context, {
        patterns: ['needle'],
        scopes: ['skill://'],
      });

      expect(locatorsOf(result)).toEqual([
        'skill://alpha/SKILL.md:L1-1',
        'skill://pdf/SKILL.md:L1-1',
      ]);
      expect(success(result).complete).toBe(true);
    });
  });

  it('returns no passage with complete true when nothing matches', async () => {
    await withRoot(async (root) => {
      const pkg = path.join(root, 'pdf');
      await mkdir(pkg);
      await writeFile(path.join(pkg, 'a.md'), lineNumbered('nothing here'));

      const result = await run(
        contextOf({ catalog: catalogOf([packageEntry('pdf', pkg)]) }),
        { patterns: ['needle'], scopes: ['skill://pdf'] },
      );

      expect(result).toEqual({
        status: 'success',
        results: [],
        complete: true,
        scopes: [{ scope: 'skill://pdf', outcome: 'complete' }],
        warnings: [],
      });
    });
  });
});

describe('native attempt', () => {
  it('appends no native.attempt: the tenant transaction is never opened', async () => {
    await withRoot(async (root) => {
      const a = await spaceFixture(root, SPACE_A, {
        'notes/a.md': lineNumbered('needle'),
      });

      const runAs = vi.fn(() =>
        Promise.reject(new Error('grep never opens a tenant transaction')),
      );

      const context: ToolContext = {
        ...contextOf({
          resolver: knowledgeResolver(new Map([[SPACE_A, a.binding]])),
        }),
        ownerDb: { run: runAs },
      };

      const result = await run(context, {
        patterns: ['needle'],
        scopes: [`kb://${SPACE_A}/notes`],
      });

      expect(result).toMatchObject({ status: 'success' });
      expect(runAs).not.toHaveBeenCalled();
    });
  });
});

describe('unavailable catalog', () => {
  it('fails a skill scope when the catalog reports itself unavailable', async () => {
    const result = await run(
      contextOf({
        catalog: {
          getSnapshot: () => ({
            available: false,
            directories: [],
            entries: [],
            diagnostics: ['unreadable'],
          }),
        },
      }),
      { patterns: ['x'], scopes: ['skill://pdf'] },
    );

    expect(result).toMatchObject({
      status: 'success',
      complete: false,
      scopes: [
        {
          scope: 'skill://pdf',
          outcome: 'unavailable',
          reason: 'skill_catalog_unavailable',
        },
      ],
    });
  });
});

describe('pattern and scope ordering', () => {
  it('refuses an over-bound UTF-8 pattern at the input boundary', () => {
    expect(
      searchInputSchema.safeParse({
        patterns: ['é'.repeat(300)],
        scopes: ['machine://dev/notes'],
      }).success,
    ).toBe(false);
  });

  it('refuses an oversized later pattern before execution', () => {
    expect(
      searchInputSchema.safeParse({
        patterns: [String.raw`(a)\1`, 'é'.repeat(300)],
        scopes: ['machine://dev/notes'],
      }).success,
    ).toBe(false);
  });

  it('compiles a pattern exactly at the 512-byte bound', async () => {
    await withRoot(async (root) => {
      const pkg = path.join(root, 'pdf');
      await mkdir(pkg);
      await writeFile(
        path.join(pkg, 'SKILL.md'),
        lineNumbered('x'.repeat(512)),
      );

      const result = await run(
        contextOf({ catalog: catalogOf([packageEntry('pdf', pkg)]) }),
        { patterns: ['x'.repeat(512)], scopes: ['skill://pdf'] },
      );

      expect(locatorsOf(result)).toEqual(['skill://pdf/SKILL.md:L1-1']);
    });
  });
});

describe('matching modes', () => {
  async function packageWith(root: string, content: string): Promise<string> {
    const pkg = path.join(root, 'pdf');
    await mkdir(pkg, { recursive: true });
    await writeFile(path.join(pkg, 'SKILL.md'), lineNumbered(content));

    return pkg;
  }

  it('matches case-sensitively unless ignoreCase asks otherwise', async () => {
    await withRoot(async (root) => {
      const pkg = await packageWith(root, 'Needle in a haystack');

      const context = contextOf({
        catalog: catalogOf([packageEntry('pdf', pkg)]),
      });

      expect(
        await run(context, { patterns: ['needle'], scopes: ['skill://pdf'] }),
      ).toMatchObject({ status: 'success', results: [] });
      expect(
        locatorsOf(
          await run(context, {
            patterns: ['needle'],
            ignoreCase: true,
            scopes: ['skill://pdf'],
          }),
        ),
      ).toEqual(['skill://pdf/SKILL.md:L1-1']);
    });
  });

  it('reads metacharacters as syntax unless literal asks otherwise', async () => {
    await withRoot(async (root) => {
      const pkg = await packageWith(root, 'axb');

      const context = contextOf({
        catalog: catalogOf([packageEntry('pdf', pkg)]),
      });

      expect(
        locatorsOf(
          await run(context, { patterns: ['a.b'], scopes: ['skill://pdf'] }),
        ),
      ).toEqual(['skill://pdf/SKILL.md:L1-1']);
      expect(
        await run(context, {
          patterns: ['a.b'],
          literal: true,
          scopes: ['skill://pdf'],
        }),
      ).toMatchObject({ status: 'success', results: [] });
    });
  });
});

describe('no model cursor', () => {
  it('refuses a cursor input as an unknown property', () => {
    // The strict input object has no `cursor` field any more, so the runner
    // refuses one before any scope is admitted.
    expect(
      searchInputSchema.safeParse({ patterns: ['needle'], cursor: 'abc' })
        .success,
    ).toBe(false);
  });

  it('returns no cursor from a walk a bound stopped', async () => {
    await withRoot(async (root) => {
      const pkg = path.join(root, 'pdf');
      await mkdir(pkg);
      await writeFile(path.join(pkg, 'a.md'), lineNumbered('miss'));
      await writeFile(path.join(pkg, 'b.md'), lineNumbered('needle'));

      const result = await run(
        contextOf({
          catalog: catalogOf([packageEntry('pdf', pkg)]),
          searchBounds: {
            maxFilesExamined: 1,
            maxEntriesListed: null,
            maxBytesRead: null,
            maxFileBytes: null,
          },
        }),
        { patterns: ['needle'], scopes: ['skill://pdf'] },
      );

      expect(result).toMatchObject({
        status: 'success',
        results: [],
        complete: false,
      });
      expect(warningsOf(result)).toEqual([{ kind: 'file_bound', count: 1 }]);
      expect(result).not.toHaveProperty('cursor');
    });
  });

  it('leaves an empty result when a bound stops before the first match', async () => {
    await withRoot(async (root) => {
      const pkg = path.join(root, 'pdf');
      await mkdir(pkg);
      // The listing bound stops the walk after the first entry, so the second
      // file's match is never reached.
      await writeFile(path.join(pkg, 'a.md'), lineNumbered('miss'));
      await writeFile(path.join(pkg, 'b.md'), lineNumbered('needle'));

      const result = await run(
        contextOf({
          catalog: catalogOf([packageEntry('pdf', pkg)]),
          searchBounds: {
            maxFilesExamined: null,
            maxEntriesListed: 1,
            maxBytesRead: null,
            maxFileBytes: null,
          },
        }),
        { patterns: ['needle'], scopes: ['skill://pdf'] },
      );

      expect(result).toMatchObject({ status: 'success', results: [] });
      expect(success(result).complete).toBe(false);
      expect(warningsOf(result)).toEqual([{ kind: 'entry_bound', count: 1 }]);
      expect(result).not.toHaveProperty('cursor');
    });
  });
});

describe('scope kinds message', () => {
  const MACHINES = new MachineConnector({
    machines: undefined,
    hubVersion: 'test',
    bindIdentity: () => Promise.resolve('match'),
    onContact: () => undefined,
  });

  it.each([
    [{}, 'search requires scopes, and this process has no searchable backend.'],
    [
      { localMachine: 'host-a' },
      'search requires scopes: this process can search paths on the current Machine.',
    ],
    [
      { machines: MACHINES },
      'search requires scopes: this process can search machine:// locators.',
    ],
    [
      { knowledgeResolver: knowledgeResolver(new Map()) },
      'search requires scopes: this process can search kb:// locators.',
    ],
    [
      { skillCatalog: catalogOf([]) },
      'search requires scopes: this process can search skill:// locators.',
    ],
    [
      {
        knowledgeResolver: knowledgeResolver(new Map()),
        skillCatalog: catalogOf([]),
      },
      'search requires scopes: this process can search kb:// locators, and skill:// locators.',
    ],
    [
      {
        localMachine: 'host-a',
        knowledgeResolver: knowledgeResolver(new Map()),
        skillCatalog: catalogOf([]),
      },
      'search requires scopes: this process can search paths on the current Machine, kb:// locators, and skill:// locators.',
    ],
  ])(
    'names only the backends this process can serve',
    async (extra, message) => {
      const result = await run(
        { ...contextOf(), ...extra },
        { patterns: ['x'] },
      );

      expect(result).toEqual({
        status: 'error',
        type: 'invalid_input',
        message,
      });
    },
  );
});

describe('walk failures', () => {
  it('propagates a cancellation the walk raised instead of a result', async () => {
    await withRoot(async (root) => {
      const pkg = path.join(root, 'pdf');
      await mkdir(pkg);
      await writeFile(path.join(pkg, 'SKILL.md'), lineNumbered('needle'));
      const controller = new AbortController();
      const catalog = catalogOf([packageEntry('pdf', pkg)]);

      const context: ToolContext = {
        ...contextOf(),
        abortSignal: controller.signal,
        skillCatalog: {
          getSnapshot: (sources) => {
            // Cancel while the scope resolves: the entry check has already
            // run, so the cancellation has to travel out of the walk itself.
            controller.abort();

            return catalog.getSnapshot(sources);
          },
        },
      };

      await expect(
        run(context, { patterns: ['needle'], scopes: ['skill://pdf/**'] }),
      ).rejects.toMatchObject({ name: 'AbortError' });
    });
  });

  it('returns the closed result a scope failed with instead of throwing', async () => {
    await withRoot(async (root) => {
      const pkg = path.join(root, 'pdf');
      await mkdir(pkg);

      const result = await run(
        contextOf({ catalog: catalogOf([packageEntry('pdf', pkg)]) }),
        { patterns: ['needle'], scopes: ['skill://pdf/absent/**'] },
      );

      expect(result).toMatchObject({
        status: 'success',
        complete: false,
        scopes: [
          {
            outcome: 'unavailable',
            reason: 'skill_unavailable',
          },
        ],
      });
    });
  });
});

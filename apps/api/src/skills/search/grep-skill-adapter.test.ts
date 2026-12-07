import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { bindOwnerRunner } from '../../db/tenant-db.service';
import { SkillCatalog } from '../skill-catalog';
import { resolveSkillPackage } from './grep-skill-package';
import { skillSearchAdapter } from './grep-skill-adapter';
import type { SearchAdapterCall } from '../../sdk';

function walkedSkillAdapter() {
  if (skillSearchAdapter.source !== 'walked')
    throw new Error('The skill adapter must be a walked adapter.');

  return skillSearchAdapter;
}

const admission = {
  admit: () => true,
  allows: () => true,
  refused: 0,
  recordRefusals() {},
};

const budget = {
  files: 10,
  entries: 100,
  bytes: 10_000,
  maxFileBytes: 10_000,
  deadlineMs: 1000,
  limit: 10,
  pageUnits: 10,
  fixedReserve: 1,
};

function context(skillCatalog?: SkillCatalog) {
  return {
    configuredCredentials: [],
    userId: 'owner-a',
    chatId: 'chat-a',
    ownerDb: bindOwnerRunner(
      { runAs: () => Promise.reject(new Error('unused')) },
      'owner-a',
    ),
    skillCatalog,
  };
}

function call(scope: string, skillCatalog?: SkillCatalog): SearchAdapterCall {
  return {
    context: context(skillCatalog),
    scope,
    index: 4,
    args: { patterns: ['needle'], literal: true, ignoreCase: false },
    budget,
    deadlineAt: Date.now() + 1000,
    admission,
  };
}

function packageAt(root: string, name: string): string {
  const directory = path.join(root, name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: test skill\n---\nneedle\n`,
  );

  return directory;
}

describe('resolveSkillPackage', () => {
  it('rejects a catalog package directory that is not an absolute host path', async () => {
    const outcome = await resolveSkillPackage({
      context: context(),
      skillDirectory: 'relative/package',
      name: 'alpha',
      rawPath: '',
      index: 0,
      admission,
      deadlineAt: Date.now() + 1000,
    });

    expect(outcome).toMatchObject({
      result: { status: 'error', type: 'skill_unavailable' },
    });
  });

  it('uses the resource prefix as the package walk root and locator base', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'skill-grep-package-'));

    try {
      mkdirSync(path.join(root, 'references'));
      writeFileSync(path.join(root, 'references', 'guide.md'), 'needle\n');

      const outcome = await resolveSkillPackage({
        context: context(),
        skillDirectory: root,
        name: 'alpha',
        rawPath: 'references/guide.md',
        index: 7,
        admission,
        deadlineAt: Date.now() + 1000,
      });

      expect(outcome).toMatchObject({
        scopes: [
          { index: 7, locatorPrefix: 'skill://alpha/references/guide.md' },
        ],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('skillSearchAdapter', () => {
  it('advertises only regex and literal search modes', () => {
    expect(skillSearchAdapter.modes).toEqual(['regex', 'literal']);
    expect(skillSearchAdapter.scheme).toBe('skill');
  });
  it('refuses selector colons in names and resources, including an empty name', () => {
    expect(
      skillSearchAdapter.refuse('skill://alpha:3', 'alpha:3'),
    ).toMatchObject({
      type: 'invalid_path',
    });
    expect(
      skillSearchAdapter.refuse('skill://alpha/a:b', 'alpha/a:b'),
    ).toMatchObject({ type: 'invalid_path' });
    expect(skillSearchAdapter.refuse('skill:///a:3', '/a:3')).toMatchObject({
      type: 'invalid_path',
    });
  });

  it('rejects name globs and refuses unsupported path patterns', () => {
    expect(skillSearchAdapter.refuse('skill://alpha*', 'alpha*')).toMatchObject(
      {
        type: 'invalid_path',
        message: 'A skill name cannot hold a glob.',
      },
    );
    expect(
      skillSearchAdapter.refuse('skill://alpha/a*.md', 'alpha/a*.md'),
    ).toBeUndefined();
    expect(
      skillSearchAdapter.refuse('skill://alpha/a/{x,y}.md', 'alpha/a/{x,y}.md'),
    ).toBeDefined();
    expect(skillSearchAdapter.refuse('skill://alpha', 'alpha')).toBeUndefined();
  });

  it('reads one package resource and keeps the original scope index', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'skill-grep-adapter-'));

    try {
      const directory = packageAt(root, 'alpha');

      const outcome = await walkedSkillAdapter().execute(
        'literal',
        call('skill://alpha', new SkillCatalog([root])),
      );

      expect(outcome).toMatchObject({
        scopes: [{ index: 4, locatorPrefix: 'skill://alpha/' }],
      });
      expect(directory).toBe(path.join(root, 'alpha'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('resolves a package resource prefix without changing the package name', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'skill-grep-prefix-'));

    try {
      const directory = packageAt(root, 'alpha');
      mkdirSync(path.join(directory, 'references'));
      writeFileSync(path.join(directory, 'references', 'guide.md'), 'needle\n');

      const outcome = await walkedSkillAdapter().execute(
        'literal',
        call('skill://alpha/references/guide.md', new SkillCatalog([root])),
      );

      expect(outcome).toMatchObject({
        scopes: [
          { index: 4, locatorPrefix: 'skill://alpha/references/guide.md' },
        ],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('lists only proactive packages and selected manual packages in byte order', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'skill-grep-catalog-'));

    try {
      packageAt(root, 'zeta');
      packageAt(root, 'alpha');

      const outcome = await walkedSkillAdapter().execute(
        'literal',
        call('skill://', new SkillCatalog([root])),
      );

      expect(outcome).toMatchObject({
        scopes: [
          { index: 4, locatorPrefix: 'skill://alpha/' },
          { index: 5, locatorPrefix: 'skill://zeta/' },
        ],
        machines: [],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns an empty expansion when the catalog is absent', async () => {
    await expect(
      walkedSkillAdapter().execute('literal', call('skill://')),
    ).resolves.toEqual({ scopes: [], machines: [] });
  });
});

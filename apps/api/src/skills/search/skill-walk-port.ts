import { type Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { openFileStream } from '@workspace/native-file-tools';

import {
  GrepScopeFailure,
  type GrepEntry,
  type GrepWalkPort,
  type ScopeProbe,
} from '../../sdk';
import { skillUnavailableResult } from '../skill-target';

export async function probeSkillPath(
  root: string,
  signal: AbortSignal | undefined,
): Promise<ScopeProbe> {
  signal?.throwIfAborted();

  try {
    const stats = await stat(root);

    return { kind: stats.isDirectory() ? 'directory' : 'file' };
  } catch {
    return { kind: 'missing' };
  }
}

/**
 * The package tree as the operating system reports it, with links resolved the
 * way agent-skills resolves them: a link to a package file or directory is
 * searched, and a link that points back at an ancestor is a loop the walk
 * counts and never enters.
 */
export function createSkillWalkPort(
  root: string,
  signal: AbortSignal | undefined,
): GrepWalkPort {
  return {
    followsLinks: true,
    list: (rel) => listSkillDirectory(root, rel, signal),
    open: (rel) => openFileStream(skillPath(root, rel), true, signal),
  };
}

/** One package-relative path as the operating system spells it. */
function skillPath(root: string, rel: string): string {
  return rel.length === 0 ? root : path.join(root, rel);
}

async function listSkillDirectory(
  root: string,
  rel: string,
  signal: AbortSignal | undefined,
): Promise<ReadonlyArray<GrepEntry>> {
  signal?.throwIfAborted();
  const directory = skillPath(root, rel);
  let dirents: Array<Dirent>;

  try {
    dirents = await readdir(directory, { withFileTypes: true });
  } catch {
    throw new GrepScopeFailure(skillUnavailableResult());
  }

  const currentReal = await realpathOrUndefined(directory);

  return Promise.all(
    dirents.map((dirent) => skillEntry(directory, dirent, currentReal)),
  );
}

async function skillEntry(
  directory: string,
  dirent: Dirent,
  currentReal: string | undefined,
): Promise<GrepEntry> {
  const child = path.join(directory, dirent.name);

  if (!dirent.isSymbolicLink()) {
    if (dirent.isDirectory()) {
      const identity = await realpathOrUndefined(child);

      if (identity === undefined)
        return { name: dirent.name, kind: 'directory' };

      return { name: dirent.name, kind: 'directory', identity };
    }

    return { name: dirent.name, kind: dirent.isFile() ? 'file' : 'other' };
  }

  const real = await realpathOrUndefined(child);

  if (real === undefined) return { name: dirent.name, kind: 'link' };

  // A link back to the directory being listed, or to one of its ancestors, is
  // the loop the walk must not enter.
  if (
    currentReal !== undefined &&
    (real === currentReal || currentReal.startsWith(`${real}${path.sep}`))
  ) {
    return { name: dirent.name, kind: 'link' };
  }

  try {
    const stats = await stat(child);

    if (stats.isDirectory()) {
      return { name: dirent.name, kind: 'directory', identity: real };
    }

    return { name: dirent.name, kind: stats.isFile() ? 'file' : 'other' };
  } catch {
    return { name: dirent.name, kind: 'link' };
  }
}

async function realpathOrUndefined(
  target: string,
): Promise<string | undefined> {
  try {
    return await realpath(target);
  } catch {
    return undefined;
  }
}

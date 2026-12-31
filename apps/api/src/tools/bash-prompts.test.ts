import type * as NodeFs from 'node:fs';
import path from 'node:path';
import { isString } from '@workspace/runtime-safety';
import { expect, it, vi } from 'vitest';

// Supply tool templates for the shared feature install. The cold import reads
// the real package except for the one file this test removes.
const prompts = path.join(__dirname, 'prompts');
let missing: string | undefined;

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof NodeFs>();

  const setupPrompt = (file: NodeFs.PathOrFileDescriptor) =>
    missing === undefined && isString(file) && path.dirname(file) === prompts;

  return {
    ...fs,
    statSync: (file: NodeFs.PathLike, options?: NodeFs.StatOptions) => {
      if (setupPrompt(file)) return { isFile: () => true };

      return file === missing ? undefined : fs.statSync(file, options);
    },
    readFileSync: (
      file: NodeFs.PathOrFileDescriptor,
      encoding?: BufferEncoding,
    ) => (setupPrompt(file) ? 'Tool prompt' : fs.readFileSync(file, encoding)),
  };
});

it('fails to load Bash before execution if the packaged SSH refusal is missing', async () => {
  missing = path.join(prompts, 'ssh-background-refusal.md');
  vi.resetModules();

  await expect(import('./bash.js')).rejects.toThrow(
    `Packaged prompt template missing: ssh-background-refusal (expected ${missing})`,
  );
});

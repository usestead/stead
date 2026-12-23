import { readFileSync } from 'node:fs';
import path from 'node:path';

import { parse as parseJsonc } from 'jsonc-parser';
import { Request, Response } from 'undici';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bindOwnerRunner } from '../db/tenant-db.service';
import { nativeReadTool } from '../tools/native-files';
import { compileToolPermissionMap } from '../tools/permissions';
import { runTool } from '../tools/runner';
import {
  createWebReadExecutor,
  realWebReadDeps,
  type WebReadDeps,
} from './execute';

const BLOB = 'https://github.com/o/r/blob/main/secret.ts';
const SHA = '578a73e564a59172481c7ad3f34b0889b95d54aa';

const PAGE = path.resolve(
  __dirname,
  '../../../../docs/product/operator/tool-call-permissions.md',
);

const SECTION =
  /^## Rejecting a web resource\n[\s\S]*?```jsonc\n([\s\S]*?)```/mu;

const clause = z.object({ field: z.literal('path'), regex: z.string() });

const documentedConfig = z.object({
  tools: z.object({
    permissions: z.object({
      read: z.object({
        allow: z.literal(true),
        reject: z.tuple([clause, clause]),
      }),
    }),
  }),
});

/** The file clause and the repository clause, exactly as the page gives them. */
function documentedRejects() {
  const example = SECTION.exec(readFileSync(PAGE, 'utf8'))?.[1] ?? '';

  return documentedConfig.parse(
    parseJsonc(example, [], { allowTrailingComma: true }),
  ).tools.permissions.read.reject;
}

/** Runs one admitted-or-refused `read` with the GitHub adapter enabled, and
 *  reports its result with every URL that left the process. */
async function readUnder(reject: z.infer<typeof clause>, url: string) {
  const requests: Array<string> = [];

  const fetch = vi.fn<NonNullable<WebReadDeps['fetch']>>((input) => {
    requests.push(new Request(input).url);

    return Promise.resolve(
      new Response('file text', { headers: { 'content-type': 'text/plain' } }),
    );
  });

  const execute = createWebReadExecutor({
    ...realWebReadDeps,
    fetch,
    resolve: () => Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
  });

  const result = await runTool(
    {
      ...nativeReadTool,
      execute: (context) =>
        execute(context, { operation: 'read', input: { path: url } }),
    },
    { path: url },
    {
      userId: 'owner',
      chatId: 'chat',
      productUserAgent: 'stead/0.0.0-test',
      configuredCredentials: [],
      webAdapters: [{ id: 'github', use: 'github' }],
      permissionPolicy: compileToolPermissionMap(
        { read: { allow: true, reject: [reject] } },
        'documented-policy',
      ),
      ownerDb: bindOwnerRunner(
        { runAs: () => Promise.reject(new Error('no database in this test')) },
        'owner',
      ),
    },
    30,
  );

  return { result, requests };
}

const REFUSED = {
  result: { status: 'error', type: 'permission_denied' },
  requests: [],
};

const OTHER_SPELLINGS = [
  'https://github.com/O/R/blob/main/secret.ts',
  'https://github.com/o/r/blob/HEAD/secret.ts',
  `https://github.com/o/r/blob/${SHA}/secret.ts`,
  'https://raw.githubusercontent.com/o/r/main/secret.ts',
  'https://api.github.com/repos/o/r/contents/secret.ts',
];

// The page lives at the repository root, outside this package, so Stryker's
// sandbox cannot see it.
describe.skipIf(process.env.STRYKER_MUTATOR_WORKER !== undefined)(
  'the documented web rejects',
  () => {
    it.each(['', '?plain=1', '?plain=1#L1', '#L1', '?'])(
      'refuse the file with the suffix "%s" before any request',
      async (suffix) => {
        const [file, repository] = documentedRejects();

        expect(await readUnder(file, `${BLOB}${suffix}`)).toMatchObject(
          REFUSED,
        );
        expect(await readUnder(repository, `${BLOB}${suffix}`)).toMatchObject(
          REFUSED,
        );
      },
    );

    it.each(OTHER_SPELLINGS)(
      'refuse %s only through the repository clause',
      async (url) => {
        const [file, repository] = documentedRejects();

        expect(await readUnder(repository, url)).toMatchObject(REFUSED);
        expect((await readUnder(file, url)).requests).not.toEqual([]);
      },
    );

    it('leave a sibling file and a sibling repository readable', async () => {
      const [file, repository] = documentedRejects();

      expect((await readUnder(file, `${BLOB}x`)).requests).not.toEqual([]);
      expect(
        (await readUnder(repository, 'https://github.com/o/r2')).requests,
      ).not.toEqual([]);
    });
  },
);

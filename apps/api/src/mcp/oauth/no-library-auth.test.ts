import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOTS = [
  join(__dirname, '..'),
  join(__dirname, '../../credential-store'),
];

function sources(directory: string): Array<string> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) return sources(path);

    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')
      ? [path]
      : [];
  });
}

const LIBRARY = String.raw`@modelcontextprotocol\/client`;

const BANNED_NAMES =
  /\b(auth|withOAuth|StreamableHTTPClientTransport|UnauthorizedError)\b/u;

/** Whether source text can reach an `auth()` of either library, by any import form. */
export function reachesLibraryAuth(source: string): boolean {
  const code = source
    .replaceAll(/\/\*[\s\S]*?\*\//gu, '')
    .replaceAll(/\/\/.*$/gmu, '');

  const named = new RegExp(
    String.raw`import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'${LIBRARY}'`,
    'gsu',
  );

  const namespace = new RegExp(
    String.raw`import\s*\*\s*as\s+\w+\s*from\s*'${LIBRARY}`,
    'u',
  );

  const subpath = new RegExp(String.raw`from\s*'${LIBRARY}\/(?!stdio')`, 'u');
  const dynamic = new RegExp(String.raw`import\s*\(\s*'${LIBRARY}`, 'u');

  return (
    /\bauthProvider\b/u.test(code) ||
    /\bauth\s*\(/u.test(code) ||
    [...code.matchAll(named)].some(([, names]) =>
      BANNED_NAMES.test(names ?? ''),
    ) ||
    namespace.test(code) ||
    subpath.test(code) ||
    dynamic.test(code)
  );
}

/** The libraries refresh inside `auth()` with no lease and may send a rotating token twice (D2). */
describe('MCP library authentication', () => {
  it.each([
    "import { auth } from '@modelcontextprotocol/client';",
    "import { discoverAuthorizationServerMetadata, withOAuth } from '@modelcontextprotocol/client';",
    "import * as sdk from '@modelcontextprotocol/client';",
    "import { auth } from '@modelcontextprotocol/client/auth';",
    "const sdk = await import('@modelcontextprotocol/client');",
    'const provider = { authProvider };',
    'await auth(server);',
  ])('flags %s', (source) => {
    expect(reachesLibraryAuth(source)).toBe(true);
  });

  it.each([
    "import { refreshAuthorization } from '@modelcontextprotocol/client';",
    "import { getDefaultEnvironment } from '@modelcontextprotocol/client/stdio';",
    '// auth() is never called',
  ])('passes %s', (source) => {
    expect(reachesLibraryAuth(source)).toBe(false);
  });

  it('is never reachable from Stead source', () => {
    const offenders = ROOTS.flatMap(sources).filter((path) =>
      reachesLibraryAuth(readFileSync(path, 'utf8')),
    );

    expect(offenders).toStrictEqual([]);
  });
});

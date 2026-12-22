import { describe, expect, it } from 'vitest';

import type { OwnerServerInput } from '../../credential-store/mcp-grants';
import type { McpOwnerServerRow } from '../../db/schema';
import {
  declarationRefusal,
  saveDeclaration,
} from './owner-server-declaration';

const OPERATOR = ['web'];

const SAVED_ROW: McpOwnerServerRow = {
  id: 'server-1',
  ownerUserId: 'owner-a',
  name: 'docs',
  url: 'https://mcp.example/mcp',
  authMode: 'header',
  headerName: 'X-Api-Key',
  headerCredentialId: 'header-1',
  resource: null,
  issuer: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

const none = (url = 'https://mcp.example/mcp', name = 'docs') =>
  ({ name, url, mode: 'none' }) satisfies OwnerServerInput;

const header = (name: string, value?: string) =>
  ({
    name: 'docs',
    url: 'https://mcp.example/mcp',
    mode: 'header',
    header: { name, ...(value !== undefined && { value }) },
  }) satisfies OwnerServerInput;

describe('declarationRefusal', () => {
  it('A valid declaration is saved', () => {
    expect(
      declarationRefusal(
        { name: 'docs', url: 'https://mcp.example/mcp', mode: 'oauth' },
        OPERATOR,
      ),
    ).toBeUndefined();
  });

  it.each([
    ['An http URL is refused', 'http://mcp.example/mcp'],
    ['A listed host does not allow http', 'http://mcp.lan/mcp'],
    ['a URL with user information', 'https://user:pass@mcp.example/mcp'],
    ['a URL with a user name only', 'https://user@mcp.example/mcp'],
    ['a value that is not a URL', 'mcp.example/mcp'],
  ])('%s', (_name, url) => {
    expect(declarationRefusal(none(url), OPERATOR)).toBe('invalid_url');
  });

  it.each(['WEB', 'web', 'Web'])(
    'A name collides with an operator server: %s',
    (name) => {
      expect(declarationRefusal(none(undefined, name), OPERATOR)).toBe(
        'name_collision',
      );
    },
  );

  it('A header declaration needs a value', () => {
    expect(
      declarationRefusal(
        {
          name: 'docs',
          url: 'https://mcp.example/mcp',
          mode: 'header',
        },
        OPERATOR,
      ),
    ).toBe('header_value_required');
  });

  it('a header on another mode is refused', () => {
    expect(
      declarationRefusal(
        { ...none(), header: { name: 'X-Api-Key', value: 'v' } },
        OPERATOR,
      ),
    ).toBe('invalid_header_name');
  });

  it.each(['x-api-key', 'X-Api-Key', 'Authorization', 'AUTHORIZATION'])(
    'An allowed header name: %s',
    (name) => {
      expect(declarationRefusal(header(name, 'v'), OPERATOR)).toBeUndefined();
    },
  );

  it.each([
    'Cookie',
    'Proxy-Authorization',
    'Connection',
    'Transfer-Encoding',
    'X-Forwarded-For',
    'x-forwarded-host',
    'X-Real-IP',
    'X-HTTP-Method-Override',
    'x-method-override',
    'X-Api Key',
    'X-Api:Key',
    'Authorization-X',
  ])('Another header name is refused: %s', (name) => {
    expect(declarationRefusal(header(name, 'v'), OPERATOR)).toBe(
      'invalid_header_name',
    );
  });

  it.each([
    ['A line break in the value is refused', 'a\nb'],
    ['a carriage return', 'a\rb'],
    ['a tab', 'a\tb'],
    ['a NUL', 'a\u0000b'],
    ['a DEL', 'a\u007fb'],
    ['a C1 control character', 'a\u0085b'],
    ['a character outside Latin-1', 'a\u2028b'],
    ['a value over 8 KiB', 'v'.repeat(8193)],
  ])('%s', (_name, value) => {
    expect(declarationRefusal(header('X-Api-Key', value), OPERATOR)).toBe(
      'invalid_header_value',
    );
  });

  it('a value of exactly 8 KiB is accepted', () => {
    expect(
      declarationRefusal(header('X-Api-Key', 'v'.repeat(8192)), OPERATOR),
    ).toBeUndefined();
  });

  it('an update may keep the value by sending none', () => {
    expect(declarationRefusal(header('X-Api-Key'), OPERATOR)).toBeUndefined();
  });
});

describe('saveDeclaration', () => {
  it('The value joins the protected values only once the store saved it', async () => {
    const protectedValues: Array<string> = [];
    const stored: Array<string> = [];

    const deps = {
      operatorServerIds: () => OPERATOR,
      protect: (value: string) => protectedValues.push(value),
    };

    const store = (outcome: 'saved' | 'not_found' | 'name_taken') => () => {
      stored.push(outcome);

      return Promise.resolve(
        outcome === 'saved' ? { row: SAVED_ROW } : { failure: outcome },
      );
    };

    await expect(
      saveDeclaration(deps, header('X-Api-Key', 'v-1'), store('saved')),
    ).resolves.toEqual({ row: SAVED_ROW });
    await expect(
      saveDeclaration(deps, header('X-Api-Key', 'v-2'), store('not_found')),
    ).resolves.toEqual({ failure: 'not_found' });
    await expect(
      saveDeclaration(deps, header('X-Api-Key', 'v-3'), store('name_taken')),
    ).resolves.toEqual({ failure: 'name_taken' });
    await expect(
      saveDeclaration(deps, header('Cookie', 'v-4'), store('saved')),
    ).resolves.toEqual({ failure: 'invalid_header_name' });

    expect(protectedValues).toEqual(['v-1']);
    expect(stored).toEqual(['saved', 'not_found', 'name_taken']);
  });
});

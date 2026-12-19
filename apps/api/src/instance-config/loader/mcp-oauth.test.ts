import { InstanceConfigError } from '@workspace/config-interpolation';

import { resolveMcpOAuthConfig } from './mcp-oauth';

function resolve(privateHosts?: Array<string>) {
  return resolveMcpOAuthConfig(
    privateHosts === undefined
      ? { mcpOAuth: {} }
      : { mcpOAuth: { privateHosts } },
  );
}

describe('mcpOAuth.privateHosts', () => {
  it('defaults to no host', () => {
    expect(resolveMcpOAuthConfig(undefined)).toStrictEqual({
      privateHosts: [],
    });
    expect(resolve()).toStrictEqual({ privateHosts: [] });
  });

  it.each([
    ['10.0.0.5', { host: '10.0.0.5' }],
    ['mcp.lan:8443', { host: 'mcp.lan', port: 8443 }],
    ['MCP.LAN', { host: 'mcp.lan' }],
    ['mcp.lan:443', { host: 'mcp.lan', port: 443 }],
    ['[::1]', { host: '::1' }],
    ['[FD00::5]:8443', { host: 'fd00::5', port: 8443 }],
    ['0x7f.1', { host: '127.0.0.1' }],
    ['mcp-1.lan', { host: 'mcp-1.lan' }],
    ['mcp.lan:1', { host: 'mcp.lan', port: 1 }],
    ['mcp.lan:65535', { host: 'mcp.lan', port: 65_535 }],
  ])('parses %s', (entry, expected) => {
    expect(resolve([entry]).privateHosts).toStrictEqual([expected]);
  });

  it.each([
    '',
    '10.0.0.0/8',
    '*.lan',
    'https://mcp.lan',
    'user@mcp.lan',
    'mcp.lan/path',
    'mcp.lan?x',
    'mcp.lan#x',
    'mcp.lan:',
    'mcp.lan:0',
    'mcp.lan:65536',
    'mcp.lan:http',
    '::1',
    '[::1',
    '[::1]:',
    ' mcp.lan',
    'mcp lan',
    '{env:HOST}',
    'mcp%2elan',
    String.raw`mcp\lan`,
    'mcp_lan',
  ])('rejects %j', (entry) => {
    expect(() => resolve([entry])).toThrow(InstanceConfigError);
    expect(() => resolve([entry])).toThrow(/mcpOAuth\.privateHosts\[0\]/u);
  });

  it('keeps the same host on different ports, and with and without a port', () => {
    expect(
      resolve(['mcp.lan:80', 'mcp.lan:443', 'mcp.lan']).privateHosts,
    ).toHaveLength(3);
  });

  it('rejects a repeated entry', () => {
    expect(() => resolve(['mcp.lan', 'MCP.LAN'])).toThrow(/duplicate/u);
  });
});

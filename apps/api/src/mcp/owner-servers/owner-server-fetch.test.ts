import { describe, expect, it, vi } from 'vitest';
import { Headers, Response, type fetch as UndiciFetch } from 'undici';
import { isString } from '@workspace/runtime-safety';

import { McpNotSentError } from '../egress/mcp-fetch';
import { McpGrantUnavailableError } from '../oauth/oauth-connection-fetch';
import { createOwnerServerFetch } from './owner-server-fetch';

const HEADER = { name: 'X-Api-Key', value: 'header-secret-value' };
const PUBLIC = [{ address: '93.184.216.34', family: 4 as const }];

function harness(inside: boolean) {
  const sent: Array<{ url: string; method?: string; headers: Headers }> = [];

  const transport = vi.fn<typeof UndiciFetch>((input, init) => {
    const url = isString(input)
      ? input
      : 'url' in input
        ? input.url
        : input.href;

    sent.push({
      url,
      ...(init?.method !== undefined && { method: init.method }),
      headers: new Headers(init?.headers),
    });

    return Promise.resolve(new Response(null, { status: 204 }));
  });

  const owner = createOwnerServerFetch(
    { resolve: () => Promise.resolve(PUBLIC), fetch: transport },
    { url: 'https://mcp.example/mcp', header: HEADER },
    () => inside,
  );

  return { owner, sent, transport };
}

describe('createOwnerServerFetch', () => {
  it('attaches the value only to the declared origin, over any header of the caller', async () => {
    const { owner, sent } = harness(true);

    await owner.fetch('https://mcp.example/v2/mcp', {
      method: 'POST',
      headers: { 'x-api-key': 'spoofed' },
      body: '{}',
    });
    await owner.fetch('https://other.example/mcp', {
      method: 'POST',
      headers: { 'x-api-key': 'spoofed' },
      body: '{}',
    });

    expect(
      sent.map(({ url, headers }) => [url, headers.get(HEADER.name)]),
    ).toEqual([
      ['https://mcp.example/v2/mcp', HEADER.value],
      ['https://other.example/mcp', null],
    ]);
  });

  it('sends nothing but a close outside an attempt, and the close carries no value', async () => {
    const { owner, sent, transport } = harness(false);

    await expect(
      owner.fetch('https://mcp.example/mcp', { method: 'POST', body: '{}' }),
    ).rejects.toBeInstanceOf(McpGrantUnavailableError);
    expect(transport).not.toHaveBeenCalled();

    await owner.fetch('https://mcp.example/mcp', { method: 'DELETE' });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.headers.has(HEADER.name)).toBe(false);
  });

  it('sends a request with no init as a GET', async () => {
    const { owner, sent } = harness(true);

    await owner.fetch('https://mcp.example/mcp');

    expect(sent).toEqual([
      expect.objectContaining({
        url: 'https://mcp.example/mcp',
        method: 'GET',
      }),
    ]);
  });

  it('sends nothing once disposed', async () => {
    const { owner, transport } = harness(true);

    owner.dispose();

    await expect(
      owner.fetch('https://mcp.example/mcp', { method: 'POST', body: '{}' }),
    ).rejects.toBeInstanceOf(McpNotSentError);
    expect(transport).not.toHaveBeenCalled();
  });
});

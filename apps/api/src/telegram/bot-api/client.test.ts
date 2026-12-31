import { z } from 'zod';

import type {
  WebAdapterIo,
  WebFetchFailure,
  WebResponse,
} from '../../web/web-adapters';
import { createTelegramClient } from './client';

const SECRET = 'test-secret';

type Answer = Partial<WebFetchFailure> | { ok: boolean; result?: unknown };

function setup(answer: Answer) {
  const fetch = vi.fn<WebAdapterIo['fetch']>(() =>
    Promise.resolve(
      'type' in answer
        ? { message: `no route to /bot42:${SECRET}/`, type: 'x', ...answer }
        : ({
            finalUrl: `https://api.telegram.org/bot42:${SECRET}/x`,
            contentType: 'application/json',
            body: JSON.stringify(answer),
          } satisfies WebResponse),
    ),
  );

  return {
    fetch,
    client: createTelegramClient(
      { token: `42:${SECRET}`, apiOrigin: 'https://api.telegram.org' },
      fetch,
    ),
    /** The parameters of the request. */
    sent: () =>
      z
        .json()
        .parse(JSON.parse(fetch.mock.calls[0]?.[1]?.body?.text ?? 'null')),
  };
}

describe('the Bot API client', () => {
  it('reads updates below the header limit of the transport', async () => {
    const t = setup({ ok: true, result: [] });

    expect(await t.client.getUpdates(null)).toEqual({ ok: true, value: [] });
    expect(t.fetch).toHaveBeenCalledWith(
      `https://api.telegram.org/bot42:${SECRET}/getUpdates`,
      expect.objectContaining({ errorBody: true, accept: 'application/json' }),
    );
    expect(t.sent()).toEqual({
      limit: 20,
      timeout: 7,
      allowed_updates: ['message'],
    });
  });

  it('confirms with the offset', async () => {
    const t = setup({ ok: true, result: [] });
    await t.client.getUpdates(0);

    expect(t.sent()).toMatchObject({ offset: 0 });
  });

  it('keeps the id of an update whose message it cannot read', async () => {
    const t = setup({
      ok: true,
      result: [
        { update_id: 1, message: { chat: { id: 5 } } },
        { update_id: 2, edited_message: {} },
        {
          update_id: 3,
          message: { from: { id: 5 }, chat: { id: 5, type: 'private' } },
        },
      ],
    });

    expect(await t.client.getUpdates(null)).toEqual({
      ok: true,
      value: [
        { update_id: 1 },
        { update_id: 2 },
        {
          update_id: 3,
          message: { from: { id: 5 }, chat: { id: 5, type: 'private' } },
        },
      ],
    });
  });

  it('sends plain text without a link preview', async () => {
    const t = setup({ ok: true, result: {} });

    expect(await t.client.sendMessage('5', '*a*')).toMatchObject({ ok: true });
    expect(t.fetch.mock.calls[0]?.[0]).toMatch(/\/sendMessage$/u);
    expect(t.sent()).toEqual({
      chat_id: '5',
      text: '*a*',
      link_preview_options: { is_disabled: true },
    });
  });

  it('reads the username of the bot', async () => {
    const t = setup({ ok: true, result: { id: 42, username: 'stead_bot' } });

    expect(await t.client.getUsername()).toEqual({
      ok: true,
      value: 'stead_bot',
    });
    expect(t.fetch.mock.calls[0]?.[0]).toMatch(/\/getMe$/u);
  });

  it.each([
    [401, 'unauthorized'],
    [404, 'unauthorized'],
    [403, 'forbidden'],
    [409, 'conflict'],
    [429, 'rate_limit'],
    [400, 'refused'],
    [502, 'refused'],
    [undefined, 'unreachable'],
  ])(
    'names the failure of status %s without the text of the transport',
    async (httpStatus, kind) => {
      const t = setup({ type: 'http_status', httpStatus, body: 'no json' });
      const result = await t.client.getUsername();

      expect(result).toEqual({ ok: false, failure: { kind } });
      expect(JSON.stringify(result)).not.toContain(SECRET);
    },
  );

  it('reads how long Telegram asks to wait', async () => {
    const t = setup({
      type: 'http_status',
      httpStatus: 429,
      body: JSON.stringify({ ok: false, parameters: { retry_after: 40 } }),
    });

    expect(await t.client.sendMessage('5', 'a')).toEqual({
      ok: false,
      failure: { kind: 'rate_limit', retryAfterSeconds: 40 },
    });
  });

  it.each([{ ok: true }, { ok: true, result: { id: 1 } }])(
    'refuses the malformed answer %j',
    async (answer) => {
      expect(await setup(answer).client.getUsername()).toEqual({
        ok: false,
        failure: { kind: 'malformed' },
      });
    },
  );

  it('escapes a token, so it cannot name another path', async () => {
    const t = setup({ ok: true, result: [] });

    await createTelegramClient(
      { token: '42:a/../b', apiOrigin: 'http://localhost:1' },
      t.fetch,
    ).getUpdates(null);

    expect(t.fetch.mock.calls[0]?.[0]).toBe(
      'http://localhost:1/bot42:a%2F..%2Fb/getUpdates',
    );
  });
});

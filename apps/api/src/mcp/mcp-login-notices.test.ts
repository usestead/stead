import { describe, expect, it } from 'vitest';

import type { McpLoginNotices } from '../db/schema';
import {
  loginCardServer,
  oneLoginCardPerServer,
  parseMcpLoginCard,
  type McpLoginCard,
} from './mcp-login-card';
import {
  loginSurvey,
  planLoginNotices,
  recordEntryCard,
  recordedCards,
  type LoginSurvey,
} from './mcp-login-notices';

const REPLY = 'user-message-1';
const NEXT_REPLY = 'user-message-2';

const connect: McpLoginCard = {
  serverName: 'docs',
  resourceOrigin: 'https://mcp.example.com',
  issuerHost: 'auth.example.com',
  action: 'connect',
};

function confirm(digest: string, digestKeyId = 'k1'): McpLoginCard {
  return {
    serverName: 'docs',
    resourceOrigin: 'https://mcp.example.com',
    issuerHost: 'auth.example.com',
    action: 'confirm',
    confirm: {
      root: 'machine://devl/srv/work',
      resource: 'https://mcp.example.com/mcp',
      issuer: 'https://auth.example.com',
      digest,
      digestKeyId,
    },
  };
}

const declared: McpLoginCard = { serverName: 'notes', action: 'settings' };

function survey(
  cards: ReadonlyArray<McpLoginCard>,
  known: ReadonlyArray<string> = cards.map(({ serverName }) => serverName),
  connected: ReadonlyArray<string> = [],
): LoginSurvey {
  return { cards, known: new Set(known), connected: new Set(connected) };
}

describe('planLoginNotices', () => {
  it('A Run continues without the server: a server that needs a login gets one card and a state entry', () => {
    expect(planLoginNotices({}, survey([connect]), REPLY)).toStrictEqual({
      notices: { docs: { card: connect, replyTo: REPLY } },
      cards: [connect],
    });
  });

  it('No repeat while the server stays down: the next turn adds no card for the same action', () => {
    const stored = { docs: { card: connect, replyTo: REPLY } };

    expect(
      planLoginNotices(stored, survey([connect]), NEXT_REPLY),
    ).toStrictEqual({ notices: stored, cards: [] });
  });

  it('A retry keeps one notice: the reply the state names gets its card again, as it is now', () => {
    const stored = { docs: { card: connect, replyTo: REPLY } };
    const now = { ...connect, issuerHost: 'login.example.com' };

    expect(planLoginNotices(stored, survey([now]), REPLY)).toStrictEqual({
      notices: { docs: { card: now, replyTo: REPLY } },
      cards: [now],
    });
  });

  it('A changed digest gets a new card, and a changed key id too', () => {
    const stored = { docs: { card: confirm('d1'), replyTo: REPLY } };

    for (const card of [confirm('d2'), confirm('d1', 'k2'), connect]) {
      expect(
        planLoginNotices(stored, survey([card]), NEXT_REPLY),
      ).toStrictEqual({
        notices: { docs: { card, replyTo: NEXT_REPLY } },
        cards: [card],
      });
    }
  });

  it('A connected server leaves the state and can get a notice again', () => {
    const stored = { docs: { card: connect, replyTo: REPLY } };

    const connected = planLoginNotices(
      stored,
      survey([], ['docs'], ['docs']),
      NEXT_REPLY,
    );

    expect(connected).toStrictEqual({ notices: {}, cards: [] });
    expect(
      planLoginNotices(connected.notices, survey([connect]), 'user-message-3'),
    ).toStrictEqual({
      notices: { docs: { card: connect, replyTo: 'user-message-3' } },
      cards: [connect],
    });
  });

  it('A server that left the Workspace or the declarations leaves the state', () => {
    const stored = {
      docs: { card: connect, replyTo: REPLY },
      notes: { card: declared, replyTo: REPLY },
    };

    expect(
      planLoginNotices(stored, survey([], ['notes']), NEXT_REPLY),
    ).toStrictEqual({ notices: { notes: stored.notes }, cards: [] });
  });

  it('A retry keeps one entry-result card: a recorded card of this reply is added again while its server needs no new action', () => {
    const stored = recordEntryCard({}, connect, REPLY);

    expect(planLoginNotices(stored, survey([], ['docs']), REPLY)).toStrictEqual(
      { notices: stored, cards: [connect] },
    );
    expect(
      planLoginNotices(stored, survey([], ['docs']), NEXT_REPLY).cards,
    ).toStrictEqual([]);
  });

  it('A stored entry that is no card is dropped', () => {
    const stored: McpLoginNotices = {
      docs: { card: { serverName: 'docs', action: 'open' }, replyTo: REPLY },
    };

    expect(planLoginNotices(stored, survey([], ['docs']), REPLY)).toStrictEqual(
      { notices: {}, cards: [] },
    );
  });
});

describe('recordedCards', () => {
  it('lists only the cards of the named reply', () => {
    const stored = {
      docs: { card: connect, replyTo: REPLY },
      notes: { card: declared, replyTo: NEXT_REPLY },
    };

    expect(recordedCards(stored, REPLY)).toStrictEqual([connect]);
  });
});

describe('loginSurvey', () => {
  const servers = {
    workspaceCards: [connect],
    workspace: [
      { id: 'docs', state: 'unavailable' as const, reason: 'auth' },
      { id: 'wiki', state: 'available' as const },
    ],
    declared: [
      { id: 'notes', state: 'unavailable' as const, reason: 'auth' },
      {
        id: 'tickets',
        state: 'unavailable' as const,
        reason: 'header_missing',
      },
    ],
  };

  it('A server that needs a login is surveyed: a declared server in auth gets a name-only card', () => {
    expect(
      loginSurvey({ mode: 'default', origin: 'owner' }, servers),
    ).toStrictEqual({
      cards: [connect, declared],
      known: new Set(['docs', 'wiki', 'notes', 'tickets']),
      connected: new Set(['wiki']),
    });
  });

  it('A read-only attempt surveys nothing, so it keeps the state', () => {
    expect(
      loginSurvey({ mode: 'read-only', origin: 'owner' }, servers),
    ).toBeUndefined();
    expect(
      loginSurvey({ mode: 'bypass', origin: 'agent' }, servers),
    ).toBeDefined();
  });
});

describe('the declared card', () => {
  it('holds the server name and no URL', () => {
    expect(parseMcpLoginCard(declared)).toStrictEqual(declared);
    expect(
      parseMcpLoginCard({ ...declared, url: 'https://example.com/settings' }),
    ).toBeUndefined();
  });
});

describe('oneLoginCardPerServer', () => {
  it('A Continue replaces a kept card: the last card of each server wins and other parts stay', () => {
    const kept = { type: 'data-mcp-login-card', data: confirm('d1') };
    const tool = { type: 'tool-read', toolCallId: 'call-1' };
    const other = { type: 'data-mcp-login-card', data: declared };
    const current = { type: 'data-mcp-login-card', data: confirm('d2') };

    expect(oneLoginCardPerServer([kept, tool, other, current])).toStrictEqual([
      tool,
      other,
      current,
    ]);
    expect(loginCardServer(tool)).toBeUndefined();
  });
});

import type { McpLoginNotices, RunOrigin } from '../db/schema';
import type { PermissionMode } from '../db/schema/permission-mode';
import {
  parseMcpLoginCard,
  sameLoginAction,
  type McpLoginCard,
} from './mcp-login-card';
import { usesOwnerCredentials } from './workspace/attempt-scope';
import {
  isOperatorName,
  ownerScopedServers,
  type WorkspaceMcpServerState,
} from './workspace/workspace-mcp-entries';

/** What an attempt start saw of its owner-scoped servers (D11). */
export type LoginSurvey = Readonly<{
  /** The card of each server that needs an action of the owner now. */
  cards: ReadonlyArray<McpLoginCard>;
  /** Every owner-scoped server of the attempt: the Workspace entries and the declarations. */
  known: ReadonlySet<string>;
  /** The servers this attempt connected. */
  connected: ReadonlySet<string>;
}>;

/**
 * The survey of an attempt that may use owner Credentials, or `undefined`
 * for a `read-only` attempt or another origin: that attempt starts no
 * owner-scoped server, so it adds no notice and keeps the state as it is.
 */
export function loginSurvey(
  attempt: Readonly<{ mode: PermissionMode; origin: RunOrigin }>,
  servers: Readonly<{
    workspaceCards: ReadonlyArray<McpLoginCard>;
    workspace: ReadonlyArray<WorkspaceMcpServerState>;
    declared: ReadonlyArray<WorkspaceMcpServerState>;
  }>,
): LoginSurvey | undefined {
  if (attempt.mode === 'read-only' || !usesOwnerCredentials(attempt.origin)) {
    return undefined;
  }

  const all = ownerScopedServers(servers.declared, servers.workspace);
  const declaredNames = servers.declared.map(({ id }) => id);

  // A client set from before the declaration can still report its login.
  const workspaceCards = servers.workspaceCards.filter(
    ({ serverName }) => !isOperatorName(serverName, declaredNames),
  );

  // A declared server in `auth` gets the name-only card that links to Settings (L4).
  const declaredCards = servers.declared
    .filter(({ state, reason }) => state === 'unavailable' && reason === 'auth')
    .map(({ id }): McpLoginCard => ({ serverName: id, action: 'settings' }));

  return {
    cards: [...workspaceCards, ...declaredCards],
    known: new Set(all.map(({ id }) => id)),
    connected: new Set(
      all.filter(({ state }) => state === 'available').map(({ id }) => id),
    ),
  };
}

/** The notice state to store, and the cards of this attempt's reply. */
export type LoginNoticePlan = {
  readonly notices: McpLoginNotices;
  readonly cards: Array<McpLoginCard>;
};

/**
 * The login-notice state after an attempt start, and the cards the attempt
 * adds to its reply (D11). A server gets a card when its state names another
 * action, digest, or key id. A server whose state names the reply of this
 * turn gets its card again, because a retry, a Continue, and a Regenerate
 * reset that reply. A server that connected or left the attempt leaves the
 * state.
 */
export function planLoginNotices(
  stored: McpLoginNotices,
  survey: LoginSurvey,
  replyTo: string,
): LoginNoticePlan {
  const notices: McpLoginNotices = {};
  const cards: Array<McpLoginCard> = [];

  for (const [server, notice] of Object.entries(stored)) {
    if (
      parseMcpLoginCard(notice.card) !== undefined &&
      survey.known.has(server) &&
      !survey.connected.has(server)
    ) {
      notices[server] = notice;
    }
  }

  for (const card of survey.cards) {
    const previous = notices[card.serverName];
    const shown = parseMcpLoginCard(previous?.card);

    // A new action, or the reply of this turn again: the card as it is now.
    if (
      shown === undefined ||
      !sameLoginAction(shown, card) ||
      previous?.replyTo === replyTo
    ) {
      notices[card.serverName] = { card, replyTo };
      cards.push(card);
    }
  }

  // An entry-result card of this reply whose server needs no action at this start.
  for (const [server, notice] of Object.entries(notices)) {
    const card = parseMcpLoginCard(notice.card);

    if (
      card !== undefined &&
      notice.replyTo === replyTo &&
      !cards.some(({ serverName }) => serverName === server)
    ) {
      cards.push(card);
    }
  }

  return { notices, cards };
}

/** The state with an entry-result card recorded for the reply of `replyTo`. */
export function recordEntryCard(
  stored: McpLoginNotices,
  card: McpLoginCard,
  replyTo: string,
): McpLoginNotices {
  return { ...stored, [card.serverName]: { card, replyTo } };
}

/** The cards the state records for the reply of `replyTo`. */
export function recordedCards(
  stored: McpLoginNotices,
  replyTo: string,
): Array<McpLoginCard> {
  return Object.values(stored).flatMap((notice) => {
    const card = parseMcpLoginCard(notice.card);

    return card !== undefined && notice.replyTo === replyTo ? [card] : [];
  });
}

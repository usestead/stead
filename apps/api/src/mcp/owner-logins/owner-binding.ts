import type { CredentialKeyRing } from '../../credential-store/credential-keys';
import type {
  BindingTarget,
  OwnerMcpBindings,
  OwnerMcpGrants,
} from '../../credential-store/mcp-grants';
import type { McpGrantBindingRow } from '../../db/schema';
import {
  definitionDigestMatches,
  keyedDefinitionDigest,
  type KeyedDefinitionDigest,
  type McpServerDefinitionFacts,
} from '../oauth/definition-digest';
import { machineWorkspaceTarget } from '../workspace/machine-workspace-servers';
import type { OwnerLoginEntry } from './owner-login';

/** The hub knows only that a Machine entry with `oauth` is remote HTTP (N12). */
const WORKSPACE_TRANSPORT = 'http';

/** The facts that the definition digest of a Workspace entry covers. */
export function workspaceEntryFacts(
  serverName: string,
  entry: OwnerLoginEntry,
): McpServerDefinitionFacts {
  return {
    serverId: serverName,
    transport: WORKSPACE_TRANSPORT,
    url: entry.url,
    oauth: entry.scope === undefined ? {} : { scope: entry.scope },
  };
}

/**
 * The earlier bindings that a new binding of one entry replaces: those of the
 * same entry under another key, and those whose key is no longer configured.
 * An equal binding is kept, so a confirmation is idempotent.
 */
export function supersededBindings(
  ring: CredentialKeyRing,
  facts: McpServerDefinitionFacts,
  rows: ReadonlyArray<McpGrantBindingRow>,
  next: KeyedDefinitionDigest,
): ReadonlyArray<string> {
  return rows.flatMap((row) => {
    const stored = { digest: row.definitionDigest, keyId: row.digestKeyId };

    if (stored.keyId === next.keyId && stored.digest === next.digest) return [];

    return !ring.byId.has(stored.keyId) ||
      definitionDigestMatches(ring, facts, stored)
      ? [row.id]
      : [];
  });
}

export type OwnerBindingDeps = {
  readonly ring: CredentialKeyRing;
  readonly readEntry: (
    target: BindingTarget,
    serverName: string,
  ) => Promise<OwnerLoginEntry | undefined>;
  readonly chatRoot: (
    ownerUserId: string,
    chatId: string,
  ) => Promise<string | null | undefined>;
  readonly bindings: Pick<OwnerMcpBindings, 'list' | 'confirm' | 'disconnect'>;
  readonly grants: Pick<OwnerMcpGrants, 'list'>;
  /** The ids of the operator servers: a Workspace entry with one of them is never bound. */
  readonly operatorServerIds: ReadonlyArray<string>;
};

/** What the entry card showed, as the confirm request carries it back. */
export type BindingConfirmRequest = {
  readonly chatId: string;
  /** The Workspace root the card was shown for: a card of another root is stale. */
  readonly root: string;
  readonly serverName: string;
  readonly resource: string;
  readonly issuer: string;
  readonly digest: KeyedDefinitionDigest;
};

export type BindingConfirmResult =
  | 'confirmed'
  | 'not_found'
  | 'name_collision'
  | 'server_changed'
  | 'no_grant';

function collides(
  operatorServerIds: ReadonlyArray<string>,
  serverName: string,
): boolean {
  const name = serverName.toLowerCase();

  return operatorServerIds.some((id) => id.toLowerCase() === name);
}

async function targetOf(
  deps: OwnerBindingDeps,
  ownerUserId: string,
  request: Pick<BindingConfirmRequest, 'chatId' | 'root'>,
): Promise<BindingTarget | 'server_changed' | undefined> {
  const root = await deps.chatRoot(ownerUserId, request.chatId);
  const workspace = root == null ? undefined : machineWorkspaceTarget(root);

  if (workspace === undefined) return undefined;

  // The Chat left the root of the card: approving it would bind another root.
  if (root !== request.root) return 'server_changed';

  return { machine: workspace.machine, rootPath: workspace.path };
}

function sameOrigin(left: string, right: string): boolean {
  return URL.parse(left)?.origin === URL.parse(right)?.origin;
}

/**
 * Confirms the use of a standing owner grant for one Workspace entry of a
 * Chat (D8). The Machine and the root come from the Chat, the entry is read
 * again from the Machine, and its digest must equal the one the card showed
 * under the key the card named. The new binding takes its digest under the
 * first key and replaces the earlier bindings of the same entry.
 */
export async function confirmBinding(
  deps: OwnerBindingDeps,
  ownerUserId: string,
  request: BindingConfirmRequest,
): Promise<BindingConfirmResult> {
  if (collides(deps.operatorServerIds, request.serverName)) {
    return 'name_collision';
  }

  const target = await targetOf(deps, ownerUserId, request);

  if (target === 'server_changed') return target;

  const entry =
    target === undefined
      ? undefined
      : await deps.readEntry(target, request.serverName);

  if (target === undefined || entry === undefined) return 'not_found';

  const facts = workspaceEntryFacts(request.serverName, entry);

  if (
    !definitionDigestMatches(deps.ring, facts, request.digest) ||
    !sameOrigin(entry.url, request.resource)
  ) {
    return 'server_changed';
  }

  const key = { resource: request.resource, issuer: request.issuer };
  const next = keyedDefinitionDigest(deps.ring, facts);

  const confirmed = await deps.bindings.confirm(
    ownerUserId,
    { ...target, serverName: request.serverName, key, digest: next },
    (rows) => supersededBindings(deps.ring, facts, rows, next),
  );

  if (!confirmed) return 'no_grant';

  return 'confirmed';
}

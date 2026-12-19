import type {
  BindingTarget,
  OwnerMcpLogins,
} from '../../credential-store/mcp-grants';
import { machineWorkspaceTarget } from '../workspace/machine-workspace-servers';
import type {
  OwnerConnectOffer,
  OwnerConnectRequest,
  OwnerLoginDeps,
  OwnerLoginEntry,
} from './owner-login';

export type OwnerConnectDeps = {
  /** Reads a Workspace entry with `oauth` from its Machine and root. */
  readonly readEntry: (
    target: BindingTarget,
    serverName: string,
  ) => Promise<OwnerLoginEntry | undefined>;
  /** Starts the owner login of one entry (`startOwnerLogin`). */
  readonly start: (request: OwnerConnectRequest) => Promise<OwnerConnectOffer>;
  readonly bindings: Pick<OwnerMcpLogins, 'binding'>;
  /**
   * The Workspace root of one Chat of the owner, read under the identity of
   * the owner: `undefined` when the owner has no such Chat, `null` when it is
   * bound to no Workspace.
   */
  readonly chatRoot: (
    ownerUserId: string,
    chatId: string,
  ) => Promise<string | null | undefined>;
};

/** Connect and the completion: the Connect steps, and the login they share. */
export type OwnerLoginRouteDeps = OwnerConnectDeps & {
  readonly login: OwnerLoginDeps;
};

async function connectTarget(
  deps: OwnerConnectDeps,
  input: {
    readonly ownerUserId: string;
    readonly serverName: string;
    readonly target: BindingTarget;
    readonly chatId?: string;
  },
): Promise<OwnerConnectOffer | undefined> {
  const entry = await deps.readEntry(input.target, input.serverName);

  if (entry === undefined) return undefined;

  return deps.start({ ...input, entry });
}

/**
 * Connect from the entry of a Chat: the owner comes from the session, and the
 * Machine and the root from the Chat row, never from the request. Returns
 * `undefined` when the owner has no such Chat, the Chat is in no Machine
 * Workspace, or the Workspace has no entry with `oauth` of that name.
 */
export async function connectChatEntry(
  deps: OwnerConnectDeps,
  ownerUserId: string,
  input: { readonly chatId: string; readonly serverName: string },
): Promise<OwnerConnectOffer | undefined> {
  const root = await deps.chatRoot(ownerUserId, input.chatId);
  const workspace = root == null ? undefined : machineWorkspaceTarget(root);

  if (workspace === undefined) return undefined;

  return connectTarget(deps, {
    ownerUserId,
    serverName: input.serverName,
    target: { machine: workspace.machine, rootPath: workspace.path },
    chatId: input.chatId,
  });
}

/**
 * Connect from a binding in Settings: the Machine, the root, and the server
 * come from the binding row of the owner. Returns `undefined` for an id that
 * names no binding of this owner, or an entry that is gone.
 */
export async function connectBinding(
  deps: OwnerConnectDeps,
  ownerUserId: string,
  bindingId: string,
): Promise<OwnerConnectOffer | undefined> {
  const binding = await deps.bindings.binding(ownerUserId, bindingId);

  if (binding === undefined) return undefined;

  return connectTarget(deps, {
    ownerUserId,
    serverName: binding.serverName,
    target: { machine: binding.machine, rootPath: binding.rootPath },
  });
}

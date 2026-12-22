import { type RunOrigin } from '../../db/schema';
import type { McpOAuthConnector } from '../oauth/operator-connector';
import type { MachineWorkspaceTarget } from './machine-workspace-servers';
import {
  createWorkspaceConnector,
  type WorkspaceConnectorDeps,
} from './workspace-oauth-connector';

/**
 * Whether a Run of each origin may use an owner Credential (D7). A new
 * origin fails to compile here until a change decides it.
 */
const OWNER_CREDENTIAL_ORIGINS = {
  owner: true,
  agent: true,
} as const satisfies Record<RunOrigin, boolean>;

export function usesOwnerCredentials(origin: RunOrigin): boolean {
  return OWNER_CREDENTIAL_ORIGINS[origin];
}

/** The owner and the origin of the Run attempt that starts a Chat's client set. */
export type WorkspaceAttemptScope = Readonly<{
  ownerUserId: string;
  origin: RunOrigin;
  /** The attempt's abort: the wait for a changed grant ends with it. */
  signal?: AbortSignal | undefined;
}>;

/** What lets an owner-scoped request leave: an attempt start, or an attempt hold. */
export type AttemptGate = {
  starting: number;
  /** The set this gate belongs to, once it exists: its attempt holds count. */
  record?: { readonly activeAttempts: number };
};

export function inAttempt(gate: AttemptGate): boolean {
  return gate.starting > 0 || (gate.record?.activeAttempts ?? 0) > 0;
}

/** Counts a connect that an attempt start launched as that start until it settles (N48). */
export function holdUntilSettled(
  gate: AttemptGate,
  connect: Promise<void>,
): void {
  gate.starting += 1;
  void connect.finally(() => {
    gate.starting -= 1;
  });
}

/**
 * The owner connector of a new set, when the attempt that starts it may use
 * owner Credentials: the owner comes from the Run, never from the Machine.
 */
export function ownerConnector(
  deps: WorkspaceConnectorDeps | undefined,
  scope: WorkspaceAttemptScope | undefined,
  target: MachineWorkspaceTarget | undefined,
  gate: AttemptGate,
): McpOAuthConnector | undefined {
  if (
    deps === undefined ||
    target === undefined ||
    scope === undefined ||
    !usesOwnerCredentials(scope.origin)
  ) {
    return undefined;
  }

  return createWorkspaceConnector(deps, {
    ownerUserId: scope.ownerUserId,
    target: { machine: target.machine, rootPath: target.path },
    inAttempt: () => inAttempt(gate),
  });
}

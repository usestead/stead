import { type RunOrigin } from '../../db/schema';
import type { McpOAuthConnector } from '../oauth/operator-connector';
import type { McpRuntimeService } from '../mcp-runtime.service';
import type {
  MachineWorkspaceTarget,
  WorkspaceServerConfig,
} from './machine-workspace-servers';
import { configuredEntries, isOAuthEntry } from './workspace-mcp-entries';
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
  // Nobody is present, and the Run can read hostile text (scheduled-runs D7).
  schedule: false,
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

/**
 * At an attempt start: one reconnect of each owner-scoped server, with the
 * changed-grant wait, while the gate counts the start as inside the attempt.
 */
export async function reconnectHolding(
  gate: AttemptGate,
  scope: WorkspaceAttemptScope | undefined,
  runtime: Pick<McpRuntimeService, 'reconnectOwnerScoped'>,
): Promise<void> {
  if (scope === undefined || !usesOwnerCredentials(scope.origin)) return;
  gate.starting += 1;

  try {
    const connects = await runtime.reconnectOwnerScoped(scope.signal);

    // Each connect keeps the gate open until it settles (N48).
    for (const connect of connects) holdUntilSettled(gate, connect);
  } finally {
    gate.starting -= 1;
  }
}

/** Whether a set with these entries would get an owner connector under `scope`. */
function allowsOwnerConnector(
  scope: WorkspaceAttemptScope | undefined,
  configs: ReadonlyArray<WorkspaceServerConfig>,
): boolean {
  return (
    scope !== undefined &&
    usesOwnerCredentials(scope.origin) &&
    configuredEntries(configs, { operator: [], declared: [] }).some(
      isOAuthEntry,
    )
  );
}

/** Whether a set holds an owner connector and must not, or the reverse. */
export function needsRestart(
  scope: WorkspaceAttemptScope | undefined,
  set: {
    readonly gate?: AttemptGate;
    readonly configs: ReadonlyArray<WorkspaceServerConfig>;
  },
): boolean {
  return (set.gate === undefined) === allowsOwnerConnector(scope, set.configs);
}

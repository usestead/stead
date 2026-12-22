/**
 * The entries one Workspace's MCP configuration resolves to: the configured
 * servers (as the runtime needs them), and the state each reports once the
 * runtime has answered. A server whose id collides with the operator's own
 * catalog case-insensitively is not a Workspace entry: two ids that differ only
 * in case would be one tool name.
 */

import {
  type ConfiguredServerConfig,
  type WorkspaceServerConfig,
} from './machine-workspace-servers';
import {
  type McpRuntimeDefinition,
  type McpRuntimeServerState,
} from '../mcp-runtime.service';

/** One server's report, before the runtime has spoken for it. */
export type WorkspaceMcpServerState = Readonly<{
  id: string;
  state: 'available' | 'unavailable';
  reason?: string;
}>;

/** One configured server as the runtime starts it. */
export function runtimeDefinition(
  config: ConfiguredServerConfig,
): McpRuntimeDefinition {
  return { ...config.definition, protectedValues: config.protectedValues };
}

/** The server ids a Workspace entry must not take: the operator's, and the ones the Chat's owner declared. */
export type EntryNames = Readonly<{
  operator: ReadonlyArray<string>;
  declared: ReadonlyArray<string>;
}>;

/** The Workspace's configured servers, minus the id collisions with operator and declared servers. */
export function configuredEntries(
  configs: ReadonlyArray<WorkspaceServerConfig>,
  names: EntryNames,
): ReadonlyArray<ConfiguredServerConfig> {
  return configs.filter(
    (config): config is ConfiguredServerConfig =>
      config.state === 'configured' && collisionOf(config, names) === undefined,
  );
}

/** One entry's report: its own refusal, a collision, or what the runtime answered. */
export function entryState(
  config: WorkspaceServerConfig,
  names: EntryNames,
  states: ReadonlyArray<McpRuntimeServerState>,
): WorkspaceMcpServerState {
  if (config.state === 'unavailable') {
    return unavailable(config.id, config.reason);
  }

  const collision = collisionOf(config, names);

  return collision === undefined
    ? runtimeState(config.id, states)
    : unavailable(config.id, collision);
}

/** A Workspace entry that the hub opens with an owner grant (D3). */
export function isOAuthEntry(config: ConfiguredServerConfig): boolean {
  return 'oauth' in config.definition;
}

/**
 * Why an operator server keeps a configured entry from starting, if it does.
 * A plain entry that equals an operator id shadows it; one that differs only
 * in case would be a second spelling of one tool name. An entry with `oauth`
 * never shadows: any match in any ASCII case is `name_collision`, or a
 * repository could attach an owner grant to an operator server's permission
 * groups (C4, S6). An entry named like a server the owner declared, in any
 * ASCII case, is `name_collision` too: the declared tools keep their ids (D9).
 */
export function collisionOf(
  config: ConfiguredServerConfig,
  names: EntryNames,
): string | undefined {
  if (isOperatorName(config.id, names.declared)) return 'name_collision';

  if (isOAuthEntry(config)) {
    return isOperatorName(config.id, names.operator)
      ? 'name_collision'
      : undefined;
  }

  return isCaseOnlyCollision(config.id, names.operator)
    ? 'case-only collision with an operator server'
    : undefined;
}

/** Every configured entry, keyed by id, as the runtime starts them. */
export function runtimeDefinitions(
  configs: ReadonlyArray<ConfiguredServerConfig>,
): Readonly<Record<string, McpRuntimeDefinition>> {
  return Object.freeze(
    Object.fromEntries(
      configs.map((config) => [config.id, runtimeDefinition(config)]),
    ),
  );
}

/** One server's state after the runtime answered, or the connecting default. */
export function runtimeState(
  id: string,
  states: ReadonlyArray<McpRuntimeServerState>,
): WorkspaceMcpServerState {
  const state = states.find((entry) => entry.serverId === id);

  if (state === undefined) return unavailable(id, 'source_connecting');

  return state.state === 'available'
    ? { id, state: 'available' }
    : unavailable(id, state.reason ?? 'source_disconnected');
}

/** One server reported as not started, with the reason it gave. */
export function unavailable(
  id: string,
  reason: string,
): WorkspaceMcpServerState {
  return { id, state: 'unavailable', reason };
}

/** Whether `id` equals an operator server id in any ASCII case. */
export function isOperatorName(
  id: string,
  operatorIds: ReadonlyArray<string>,
): boolean {
  return operatorIds.some(
    (operatorId) => asciiFold(operatorId) === asciiFold(id),
  );
}

/**
 * The owner-scoped servers of one attempt, each name once. A server the owner
 * declared holds its name in any ASCII case (D9), so a Workspace entry with
 * that name reports nothing: a repository cannot add a second state to it.
 */
export function ownerScopedServers(
  declared: ReadonlyArray<WorkspaceMcpServerState> = [],
  workspace: ReadonlyArray<WorkspaceMcpServerState> = [],
): ReadonlyArray<WorkspaceMcpServerState> {
  const names = declared.map(({ id }) => id);

  return [
    ...declared,
    ...workspace.filter(({ id }) => !isOperatorName(id, names)),
  ];
}

export function isCaseOnlyCollision(
  id: string,
  operatorIds: ReadonlyArray<string>,
): boolean {
  return operatorIds.some(
    (operatorId) =>
      operatorId !== id && asciiFold(operatorId) === asciiFold(id),
  );
}

function asciiFold(value: string): string {
  return value.replaceAll(/[A-Z]/gu, (letter) => letter.toLowerCase());
}

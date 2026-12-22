import type {
  ServerTransitions,
  ToolAvailabilityPayload,
} from '../../chats/context-item-producers';
import { compareCodePoints } from '../../canonical-json';
import type {
  TurnServerAvailabilityEntry,
  TurnToolAvailabilityEntry,
} from '../../db/schema';
import type { WorkspaceMcpServerState } from '../../mcp/owner-server-clients';
import { isServerToolId } from '../../tools/attempt-tool-additions';
import {
  isToolUnavailableReason,
  type ToolUnavailableReason,
} from '../../tools/turn-tool-catalog';

type ServerEntry = TurnServerAvailabilityEntry & {
  reason: ToolUnavailableReason;
};

type Records = ReadonlyArray<TurnToolAvailabilityEntry> | undefined;

function recordedServers(
  records: Records,
): ReadonlyMap<string, TurnServerAvailabilityEntry> {
  return new Map(
    (records ?? []).flatMap((entry) =>
      'server' in entry ? [[entry.server, entry] as const] : [],
    ),
  );
}

/**
 * The server entries of an attempt's availability record (add-owner-mcp-oauth
 * F5): each owner-scoped server in `auth` with no known tool id, because the
 * record cannot name it by a tool. A recorded server keeps its entry under
 * another reason, so a failure after the login is disclosed too.
 */
export function serverEntries(input: {
  servers: ReadonlyArray<WorkspaceMcpServerState>;
  toolIds: ReadonlyArray<string>;
  recorded: Records;
}): Array<ServerEntry> {
  const recorded = recordedServers(input.recorded);

  return input.servers
    .flatMap(({ id, state, reason }): Array<ServerEntry> =>
      state === 'unavailable' &&
      isToolUnavailableReason(reason) &&
      (reason === 'auth' || recorded.has(id)) &&
      !input.toolIds.some((toolId) => isServerToolId(toolId, id))
        ? [{ server: id, state, reason }]
        : [],
    )
    .sort((left, right) => compareCodePoints(left.server, right.server));
}

/**
 * What the reminder says of the servers: a new entry or another reason as
 * unavailable, and an entry whose server the attempt no longer offers as
 * removed. A server that connected leaves with no line, because its tools
 * follow the usual groups.
 */
export function serverTransitions(input: {
  entries: ReadonlyArray<ServerEntry>;
  servers: ReadonlyArray<WorkspaceMcpServerState>;
  previous: Records;
}): ServerTransitions | undefined {
  const previous = recordedServers(input.previous);

  const unavailable = input.entries
    .filter(({ server, reason }) => previous.get(server)?.reason !== reason)
    .map(({ server, reason }) => ({ id: server, reason }));

  const removed = [...previous.keys()].filter(
    (server) => !input.servers.some(({ id }) => id === server),
  );

  return unavailable.length + removed.length > 0
    ? { unavailable, removed }
    : undefined;
}

/** The tool changes and the server changes of one reminder, if there are any. */
export function withServerTransitions(
  payload: ToolAvailabilityPayload | null,
  servers: ServerTransitions | undefined,
  initial: boolean,
): ToolAvailabilityPayload | null {
  if (servers === undefined) return payload;

  return {
    ...(payload ?? {
      kind: initial ? 'initial' : 'delta',
      added: [],
      removed: [],
      unavailable: [],
      becameUnavailable: [],
      nowAvailable: [],
    }),
    servers,
  };
}

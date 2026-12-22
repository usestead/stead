import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { parseMcpToolId } from '@workspace/mcp-workspace';

import type { OwnerServerRuntimeView } from '../credential-store/mcp-grants';
import type { PermissionMode } from '../db/schema/permission-mode';
import type {
  DynamicToolExecutorResolver,
  DynamicToolResolution,
} from '../runs/snapshot-tool-execution';
import type {
  ToolUnavailableReason,
  TurnToolCandidate,
} from '../tools/turn-tool-catalog';
import {
  McpRuntimeService,
  type McpRuntimeDefinition,
} from './mcp-runtime.service';
import {
  inAttempt,
  reconnectHolding,
  usesOwnerCredentials,
  type AttemptGate,
  type WorkspaceAttemptScope,
} from './workspace/attempt-scope';
import {
  isOperatorName,
  runtimeState,
  unavailable,
  type WorkspaceMcpServerState,
} from './workspace/workspace-mcp-entries';
import {
  createWorkspaceConnector,
  OWNER_DECLARED,
  type WorkspaceConnectorDeps,
} from './workspace/workspace-oauth-connector';
import type { OperatorRuntime } from './workspace-mcp-clients';
import {
  createOwnerServerFetch,
  type OwnerServerFetch,
  type OwnerServerFetchDeps,
  type OwnerServerTarget,
} from './owner-servers/owner-server-fetch';

export {
  ownerScopedServers,
  type WorkspaceMcpServerState,
} from './workspace/workspace-mcp-entries';

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

export type OwnerServerClientsDeps = {
  /** The declarations of one owner, read on that owner's lane. */
  readonly declarations: (
    ownerUserId: string,
  ) => Promise<OwnerServerRuntimeView>;
  /** How an `oauth` declaration reaches the grants of its owner. */
  readonly oauth: WorkspaceConnectorDeps;
  /** The lookup and transport of a `none` or `header` declaration. */
  readonly egress: OwnerServerFetchDeps;
  readonly now?: () => number;
};

/** The start of a Chat's declared set: its names are known, and its servers connect. */
export type OwnerSetStart = { readonly connected: Promise<void> };

/** The declared servers of one Chat, keyed by the revision of its owner's declarations (D9). */
type OwnerSet = {
  readonly ownerUserId: string;
  readonly revision: string;
  readonly names: ReadonlyArray<string>;
  /** A declaration that never starts, and why. */
  readonly refused: ReadonlyMap<string, ToolUnavailableReason>;
  readonly runtime: McpRuntimeService;
  readonly fetches: ReadonlyArray<OwnerServerFetch>;
  readonly gate: AttemptGate;
  activeAttempts: number;
  lastUsed: number;
  /** False in an attempt that may not use it: it offers and resolves nothing. */
  offered: boolean;
};

const CONNECTED: OwnerSetStart = { connected: Promise.resolve() };

/**
 * The runtime definition of each declaration that can start, and why each
 * other one cannot. A `none` or `header` server gets its own admitted fetch,
 * and its value joins its protected values (D10).
 */
function declaredDefinitions(
  servers: OwnerServerRuntimeView['servers'],
  operatorIds: ReadonlyArray<string>,
  fetchFor: (target: OwnerServerTarget) => OwnerServerFetch,
) {
  const refused = new Map<string, ToolUnavailableReason>();
  const definitions: Record<string, McpRuntimeDefinition> = {};
  const fetches: Array<OwnerServerFetch> = [];

  for (const server of servers) {
    const header = server.mode === 'header' ? server.header : undefined;

    // An operator server keeps its id, its tools, and its groups (D9).
    if (isOperatorName(server.name, operatorIds)) {
      refused.set(server.name, 'name_collision');
    } else if (server.mode === 'oauth') {
      definitions[server.name] = { url: server.url, oauth: {} };
    } else if (server.mode === 'header' && header === undefined) {
      refused.set(server.name, 'header_missing');
    } else {
      const fetch = fetchFor({
        url: server.url,
        ...(header !== undefined && { header }),
      });

      fetches.push(fetch);
      definitions[server.name] = {
        url: server.url,
        fetch: fetch.fetch,
        protectedValues: header === undefined ? [] : [header.value],
      };
    }
  }

  return { definitions, refused, fetches };
}

/**
 * The per-Chat sets of owner-declared MCP servers (add-owner-mcp-oauth D9).
 * A set starts at a Run attempt of an owner origin that is not `read-only`,
 * is replaced when the declarations change, and stops after 30 minutes idle.
 * Every server in it is owner-scoped (D7): it sends requests only inside an
 * attempt, and it never runs on a Machine.
 */
@Injectable()
export class OwnerServerClients implements OnModuleDestroy {
  private readonly records = new Map<string, OwnerSet>();
  private readonly holds = new Set<string>();
  private readonly now: () => number;
  private readonly cleanupTimer: ReturnType<typeof setInterval>;

  constructor(
    private readonly operator: Pick<OperatorRuntime, 'snapshotServerIds'>,
    private readonly deps: OwnerServerClientsDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.cleanupTimer = setInterval(
      () => this.cleanupIdle(),
      CLEANUP_INTERVAL_MS,
    );
    this.cleanupTimer.unref?.();
  }

  /**
   * Starts or reuses the Chat's set at an attempt start. A `read-only`
   * attempt, or an origin that may not use owner Credentials, reads nothing,
   * reconnects nothing, and offers no declared tool; the cached set stays for
   * a later attempt. Resolves once the declared names are known.
   */
  async startForChat(
    chatId: string,
    scope: WorkspaceAttemptScope,
    mode: PermissionMode,
  ): Promise<OwnerSetStart> {
    this.cleanupIdle();
    const current = this.records.get(chatId);

    if (mode === 'read-only' || !usesOwnerCredentials(scope.origin)) {
      if (current !== undefined) current.offered = false;

      return CONNECTED;
    }

    const view = await this.deps.declarations(scope.ownerUserId);
    // The idle cleanup may have stopped the set during the read.
    const cached = this.records.get(chatId);

    if (
      cached?.revision === view.revision &&
      cached.ownerUserId === scope.ownerUserId
    ) {
      cached.offered = true;
      cached.lastUsed = this.now();

      return {
        connected: reconnectHolding(cached.gate, scope, cached.runtime),
      };
    }

    await this.stopForChat(chatId);

    if (view.servers.length === 0) return CONNECTED;

    const record = this.createSet(scope.ownerUserId, view);
    this.records.set(chatId, record);

    const connected = record.runtime.start().finally(() => {
      record.gate.starting -= 1;
    });

    return { connected };
  }

  /** Every declared name of the Chat's set: a Workspace server with one is `name_collision`. */
  declaredNames(chatId: string): ReadonlyArray<string> {
    return this.records.get(chatId)?.names ?? [];
  }

  /** Each declared server of the Chat's set and its state. */
  serverStates(chatId: string): ReadonlyArray<WorkspaceMcpServerState> {
    const record = this.records.get(chatId);

    // As in the candidate snapshot: an attempt that may not use them sees none.
    if (record?.offered !== true) return [];
    const states = record.runtime.snapshotServerStates();

    return record.names.map((name) => {
      const reason = record.refused.get(name);

      return reason === undefined
        ? runtimeState(name, states)
        : unavailable(name, reason);
    });
  }

  beginAttempt(chatId: string): void {
    const record = this.records.get(chatId);

    // A `read-only` attempt holds no declared set: it uses none.
    if (record?.offered !== true || this.holds.has(chatId)) return;
    record.activeAttempts += 1;
    record.lastUsed = this.now();
    this.holds.add(chatId);
  }

  endAttempt(chatId: string): void {
    const record = this.records.get(chatId);

    if (!this.holds.delete(chatId) || record === undefined) return;
    record.activeAttempts = Math.max(0, record.activeAttempts - 1);
    record.lastUsed = this.now();
    // The reconnects of an owner-scoped server stop with its attempt (D7).
    record.runtime.stopOwnerScoped();
  }

  /** The attempt's dynamic candidates, with the declared ones marked by their source. */
  snapshotCandidates(
    chatId: string,
    candidates: ReadonlyArray<TurnToolCandidate>,
  ): ReadonlyArray<TurnToolCandidate> {
    const record = this.offeredSet(chatId);

    if (record === undefined) return candidates;

    return [
      ...candidates,
      ...record.runtime.snapshotCandidates().map((candidate) => ({
        ...candidate,
        source: { ...candidate.source, owner: true as const },
      })),
    ];
  }

  resolverFor(
    chatId: string,
    fallback: DynamicToolExecutorResolver | undefined,
  ): DynamicToolExecutorResolver {
    return {
      resolveDynamicTool: (id) =>
        this.resolve(chatId, id) ??
        fallback?.resolveDynamicTool(id) ?? { state: 'not_dynamic' },
    };
  }

  async stopForChat(chatId: string): Promise<void> {
    const record = this.records.get(chatId);

    if (record === undefined) return;
    this.records.delete(chatId);
    this.holds.delete(chatId);
    await record.runtime.stop();

    for (const fetch of record.fetches) fetch.dispose();
  }

  cleanupIdle(now = this.now()): void {
    for (const [chatId, record] of this.records) {
      if (
        record.activeAttempts === 0 &&
        now - record.lastUsed >= IDLE_TIMEOUT_MS
      ) {
        void this.stopForChat(chatId);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.cleanupTimer);
    await Promise.all(
      [...this.records.keys()].map((chatId) => this.stopForChat(chatId)),
    );
  }

  private offeredSet(chatId: string): OwnerSet | undefined {
    const record = this.records.get(chatId);

    return record?.offered === true ? record : undefined;
  }

  /** A declared tool's executor, marked so that `mcpOwnerServers.allowCalls` can decide it. */
  private resolve(
    chatId: string,
    id: string,
  ): DynamicToolResolution | undefined {
    const record = this.offeredSet(chatId);
    const parsed = parseMcpToolId(id);

    if (
      record === undefined ||
      !parsed.success ||
      !record.runtime.snapshotServerIds().includes(parsed.serverId)
    ) {
      return undefined;
    }

    const resolution = record.runtime.resolveDynamicTool(id);

    if (resolution.state !== 'available') return resolution;

    return {
      ...resolution,
      executor: {
        ...resolution.executor,
        admission: { ...resolution.executor.admission, ownerServer: true },
      },
      ownerServer: parsed.serverId,
    };
  }

  private createSet(
    ownerUserId: string,
    view: OwnerServerRuntimeView,
  ): OwnerSet {
    const gate: AttemptGate = { starting: 1 };
    const inside = () => inAttempt(gate);

    const { definitions, refused, fetches } = declaredDefinitions(
      view.servers,
      this.operator.snapshotServerIds(),
      (target) => createOwnerServerFetch(this.deps.egress, target, inside),
    );

    // Only an `oauth` declaration reads a grant of the owner.
    const oauth = view.servers.some(({ mode }) => mode === 'oauth')
      ? createWorkspaceConnector(this.deps.oauth, {
          ownerUserId,
          target: OWNER_DECLARED,
          inAttempt: inside,
        })
      : undefined;

    const record: OwnerSet = {
      ownerUserId,
      revision: view.revision,
      names: view.servers.map(({ name }) => name),
      refused,
      runtime: new McpRuntimeService(definitions, {
        ...(oauth !== undefined && { oauth }),
        ownerScoped: 'every',
      }),
      fetches,
      gate,
      activeAttempts: 0,
      lastUsed: this.now(),
      offered: true,
    };

    gate.record = record;

    return record;
  }
}

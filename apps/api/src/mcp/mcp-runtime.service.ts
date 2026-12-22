import {
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import {
  DISCOVERY_DEADLINE_MS,
  McpProtocolUnsupportedError,
  McpServerClient,
  type McpDiscoveredTool,
  type McpDiscoveryResult,
  type McpMachineRuntimeDefinition,
  type McpMachineServerClientConfig,
  type McpServerClientConfig,
  type McpStdioServerClientConfig,
} from './client/mcp-server-client';
import { parseMcpToolId } from '@workspace/mcp-workspace';
import type {
  McpOAuthConnector,
  McpOAuthLogin,
  McpOAuthOpening,
  McpOAuthServer,
} from './oauth/operator-connector';
import {
  type DynamicToolExecutorResolver,
  type DynamicToolResolution,
} from '../runs/snapshot-tool-execution';
import {
  hashToolDeclaration,
  type ToolUnavailableReason,
  type TurnToolCandidate,
} from '../tools/turn-tool-catalog';
import { type Tool, type ToolContext } from '../tools/types';
import { executeMcpDispatch } from './runtime/mcp-dispatch';
import { type UnknownRecord } from '@workspace/runtime-safety';
import {
  frozenRuntimeDefinition,
  isStdio,
  type McpRuntimeServerDefinition,
} from '@workspace/mcp-workspace';

export { type McpRuntimeServerDefinition } from '@workspace/mcp-workspace';

export type { McpMachineRuntimeDefinition } from './client/mcp-server-client';

const REFRESH_BASE_MS = 60 * 60 * 1000;
const REFRESH_JITTER_MS = REFRESH_BASE_MS * 0.2;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_CAP_MS = 5 * 60 * 1000;
const SHUTDOWN_DEADLINE_MS = 5000;

/** How long an attempt start waits for an owner-scoped server that dropped since the last connect. */
const DROPPED_WAIT_MS = 5000;

/**
 * Fast-retry budget for a stdio server (design.md D5). A remote server retries
 * indefinitely because reopening a socket is cheap and the usual cause is a
 * transient network fault; respawning a child process is neither, and the usual
 * cause there is a configuration error no number of attempts resolves. Once the
 * budget is spent the record settles, and recovery moves to the periodic
 * occasion below so a host condition that outlives the budget still clears
 * without a restart.
 */
export const STDIO_MAX_FAST_ATTEMPTS = 5;

/**
 * How long a session must hold `ready` before its end refunds the fast-retry
 * budget. Comfortably longer than the ladder itself (1+2+4+8+16s), so a server
 * cycling through the ladder cannot keep earning a fresh one.
 */
export const STDIO_STABLE_AFTER_MS = 60_000;

export type McpRuntimeClient = Pick<McpServerClient, 'discover' | 'close'>;

export type McpRuntimeServerState = Readonly<{
  serverId: string;
  state: 'available' | 'unavailable';
  reason?: ToolUnavailableReason;
}>;

/**
 * Everything a runtime record may be built from: a local definition from the
 * operator or Workspace configuration, or one that lives on a Machine.
 */
export type McpRuntimeDefinition =
  | McpRuntimeServerDefinition
  | McpMachineRuntimeDefinition;

export type McpRuntimeClientFactory = (
  config:
    | McpServerClientConfig
    | McpStdioServerClientConfig
    | McpMachineServerClientConfig,
) => Promise<McpRuntimeClient>;

export type McpRuntimeOptions = Readonly<{
  clientFactory?: McpRuntimeClientFactory;
  /** How a Machine server's client is built; absent means no Machine support. */
  machineClientFactory?: (
    config: McpMachineServerClientConfig,
  ) => Promise<McpRuntimeClient>;
  random?: () => number;
  now?: () => number;
  /**
   * How a server with `oauth` connects. Absent, such a server stays `auth`
   * and opens no connection: a client set with no grant source fails closed.
   */
  oauth?: McpOAuthConnector;
  /**
   * Which servers of this runtime use an owner Credential (D7): its `oauth`
   * servers, or every server of an owner-declared set. They run no reconnect
   * timer and no periodic discovery, reconnect only at attempt start, and stop
   * reconnecting when the attempt ends.
   */
  ownerScoped?: 'oauth' | 'every';
}>;

export type McpDynamicToolResolution = DynamicToolResolution;

type LifecycleState = 'connecting' | 'ready' | 'reconnecting' | 'closing';

type RuntimeCatalogEntry = Readonly<{
  declarationHash: string;
  executor: Tool;
}>;

type RuntimeCatalog = Readonly<{
  entries: ReadonlyMap<string, RuntimeCatalogEntry>;
}>;

type OAuthConnection = Extract<McpOAuthOpening, { kind: 'connection' }>;

/** The connector and the server of an OAuth entry that has a grant source. */
type OAuthTarget = {
  readonly connector: McpOAuthConnector;
  readonly server: McpOAuthServer;
};

/** What a server in the state `auth` saw: the grants of its resource when it failed. */
type AuthRecord = Readonly<{
  resource: string;
  fingerprint: string;
  login?: McpOAuthLogin;
}>;

/** A server in `auth` and what its owner must do, for the login card. */
export type McpRuntimeLogin = Readonly<{
  serverId: string;
  resource: string;
  login: McpOAuthLogin;
}>;

type RuntimeOperation = {
  readonly generation: number;
  readonly controller: AbortController;
  client?: McpRuntimeClient;
  oauth?: OAuthConnection;
  /** The connect of this operation, for an attempt that starts while it runs. */
  connection?: Promise<void>;
  /** Until when an attempt that finds `connection` in flight waits for it: the first attempt's deadline. */
  graceUntil?: number;
};

type ServerRecord = {
  readonly serverId: string;
  readonly definition: McpRuntimeDefinition;
  generation: number;
  state: LifecycleState;
  unavailableReason: ToolUnavailableReason;
  reconnectAttempt: number;
  /** When the current session reached `ready`; undefined when it never did. */
  readyAt?: number;
  /** The last session was `ready` and ended, and no connect started since. */
  dropped?: boolean;
  catalog: RuntimeCatalog;
  rememberedIds: ReadonlySet<string>;
  client?: McpRuntimeClient;
  /** The OAuth connection of `client`, for the lost-access check of a later failure. */
  oauth?: OAuthConnection;
  /** Set while the server is `auth` and discovery named a resource. */
  auth?: AuthRecord;
  operation?: RuntimeOperation;
  timer?: ReturnType<typeof setTimeout>;
};

const EMPTY_CATALOG: RuntimeCatalog = Object.freeze({
  entries: new Map(),
});

/** The connected session `buildCatalog`/`createExecutor` build a catalog
 * entry's executor against — the three facts an in-flight tool call
 * re-checks are still current before it runs. */
type ConnectionContext = Readonly<{
  record: ServerRecord;
  generation: number;
  client: McpRuntimeClient;
}>;

/** Whether this server is a child process — on this host, or on a Machine —
 *  which is what the fast-retry budget below is sized for. */
function restartsProcess(definition: McpRuntimeDefinition): boolean {
  if (definition.transport === 'machine') return definition.kind === 'stdio';

  return isStdio(definition);
}

/** Whether this server reports diagnostics the operator should see: a local
 *  child's stderr, or anything the Machine relays for it. */
function reportsDiagnostics(definition: McpRuntimeDefinition): boolean {
  return definition.transport === 'machine' || isStdio(definition);
}

/** A Machine definition's own fields, frozen; every other definition is the
 *  shared shape's to freeze. */
function frozenDefinition(
  definition: McpRuntimeDefinition,
): McpRuntimeDefinition {
  if (definition.transport !== 'machine') {
    return frozenRuntimeDefinition(definition);
  }

  const frozen: McpMachineRuntimeDefinition = {
    transport: 'machine',
    machine: definition.machine,
    root: definition.root,
    server: definition.server,
    kind: definition.kind,
    ...(definition.protectedValues !== undefined && {
      protectedValues: Object.freeze([...definition.protectedValues]),
    }),
  };

  return Object.freeze(frozen);
}

function defaultClientFactory(
  machineClientFactory: McpRuntimeOptions['machineClientFactory'],
): McpRuntimeClientFactory {
  return (config) => {
    if ('machine' in config) {
      if (machineClientFactory === undefined) {
        return Promise.reject(
          new Error(
            'This MCP server runs on a Machine, which is not configured.',
          ),
        );
      }

      return machineClientFactory(config);
    }

    return 'command' in config
      ? McpServerClient.connectStdio(config)
      : McpServerClient.connect(config);
  };
}

/** A server with `oauth` on: it connects with a grant, or waits for a login. */
function usesOAuth(definition: McpRuntimeDefinition): boolean {
  return 'oauth' in definition && definition.oauth !== undefined;
}

function clampRandom(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;

  if (value >= 1) return 1;

  return value;
}

/** Closes the sockets of an OAuth connection when its client closes. */
function releasingOAuth(
  client: McpRuntimeClient,
  oauth: OAuthConnection | undefined,
): McpRuntimeClient {
  if (oauth === undefined) return client;

  return {
    discover: (options) => client.discover(options),
    close: () => client.close().finally(() => oauth.dispose()),
  };
}

/**
 * Resolves when `work` settles, after `ms`, or when `signal` aborts,
 * whichever is first; `work` goes on.
 */
async function settleWithin(
  work: Promise<unknown>,
  ms: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);

    if (signal?.aborted === true) resolve();
    else signal?.addEventListener('abort', () => resolve(), { once: true });
  });

  try {
    await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function closeWithoutWaiting(client: McpRuntimeClient): void {
  void client.close().catch(() => undefined);
}

export class McpRuntimeService
  implements OnModuleInit, OnModuleDestroy, DynamicToolExecutorResolver
{
  private readonly records: ReadonlyArray<ServerRecord>;
  private readonly clientFactory: McpRuntimeClientFactory;
  private readonly random: () => number;
  private readonly now: () => number;
  private readonly oauth: McpOAuthConnector | undefined;
  private readonly ownerScoped: McpRuntimeOptions['ownerScoped'];
  private readonly inFlightOperations = new Set<Promise<void>>();
  private readonly logger = new Logger(McpRuntimeService.name);

  private startPromise: Promise<void> | undefined;
  private shuttingDown = false;
  private shutdownPromise: Promise<void> | undefined;

  constructor(
    servers: Readonly<Record<string, McpRuntimeDefinition>>,
    options: McpRuntimeOptions = {},
  ) {
    this.clientFactory =
      options.clientFactory ??
      defaultClientFactory(options.machineClientFactory);
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
    this.oauth = options.oauth;
    this.ownerScoped = options.ownerScoped;
    this.records = Object.entries(servers).map(([serverId, definition]) => ({
      serverId,
      definition: frozenDefinition(definition),
      generation: 0,
      // With no grant source, a server with `oauth` on opens no connection and
      // runs no reconnect timer: it reports `auth`.
      ...(this.awaitsLogin(definition)
        ? {
            state: 'reconnecting' as const,
            unavailableReason: 'auth' as const,
          }
        : {
            state: 'connecting' as const,
            unavailableReason: 'source_connecting' as const,
          }),
      reconnectAttempt: 0,
      catalog: EMPTY_CATALOG,
      rememberedIds: new Set(),
    }));
  }
  onModuleInit(): void {
    void this.start();
  }

  async start(): Promise<void> {
    if (this.startPromise !== undefined) return this.startPromise;

    if (this.shuttingDown) return;

    for (const record of this.records) {
      if (this.awaitsLogin(record.definition)) {
        this.warnNeedsLogin(record);
      }
    }

    const operations = this.records.flatMap((record) => {
      const operation = this.beginConnect(record);

      return operation === undefined ? [] : [operation];
    });

    this.startPromise = Promise.allSettled(operations).then(() => undefined);
    await this.startPromise;
  }

  snapshotServerStates(): ReadonlyArray<McpRuntimeServerState> {
    return Object.freeze(
      this.records.map((record) =>
        record.state === 'ready'
          ? { serverId: record.serverId, state: 'available' as const }
          : {
              serverId: record.serverId,
              state: 'unavailable' as const,
              reason: record.unavailableReason,
            },
      ),
    );
  }

  /** Each server in `auth` whose connector named the action of its owner. */
  snapshotLogins(): ReadonlyArray<McpRuntimeLogin> {
    return this.records.flatMap((record) =>
      record.unavailableReason === 'auth' && record.auth?.login !== undefined
        ? [
            {
              serverId: record.serverId,
              resource: record.auth.resource,
              login: record.auth.login,
            },
          ]
        : [],
    );
  }

  snapshotServerIds(): ReadonlyArray<string> {
    return this.records.map(({ serverId }) => serverId);
  }

  snapshotCandidatesForServer(
    serverId: string,
  ): ReadonlyArray<TurnToolCandidate> {
    return this.snapshotCandidates().filter(
      (candidate) =>
        candidate.source.type === 'mcp' &&
        candidate.source.serverId === serverId,
    );
  }

  snapshotCandidates(): ReadonlyArray<TurnToolCandidate> {
    const candidates: Array<TurnToolCandidate> = [];

    for (const record of this.records) {
      if (record.state === 'ready') {
        for (const entry of record.catalog.entries.values()) {
          candidates.push(
            Object.freeze({
              source: Object.freeze({
                type: 'mcp' as const,
                serverId: record.serverId,
              }),
              state: 'available' as const,
              tool: entry.executor,
            }),
          );
        }
      } else {
        for (const id of record.rememberedIds) {
          candidates.push(
            Object.freeze({
              source: Object.freeze({
                type: 'mcp' as const,
                serverId: record.serverId,
              }),
              state: 'unavailable' as const,
              id,
              classification: 'unverified' as const,
              reason: record.unavailableReason,
            }),
          );
        }
      }
    }

    candidates.sort((left, right) => {
      const leftId = left.state === 'available' ? left.tool.id : left.id;
      const rightId = right.state === 'available' ? right.tool.id : right.id;

      return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
    });

    return Object.freeze(candidates);
  }

  resolveDynamicTool(id: string): McpDynamicToolResolution {
    const record = this.recordForToolId(id);

    if (record === undefined) return { state: 'not_dynamic' };

    if (record.state !== 'ready') return { state: 'unavailable' };
    const entry = record.catalog.entries.get(id);

    return entry === undefined
      ? { state: 'unavailable' }
      : {
          state: 'available',
          declarationHash: entry.declarationHash,
          executor: entry.executor,
        };
  }

  stop(): Promise<void> {
    this.shutdownPromise ??= this.shutdown();

    return this.shutdownPromise;
  }

  onModuleDestroy(): Promise<void> {
    return this.stop();
  }

  private recordForToolId(id: string): ServerRecord | undefined {
    return this.records.find((record) => this.isCanonicalToolId(record, id));
  }

  private isCanonicalToolId(record: ServerRecord, id: string): boolean {
    const parsed = parseMcpToolId(id);

    return parsed.success && parsed.serverId === record.serverId;
  }

  /** An OAuth server with no grant source: it reports `auth` and opens no connection. */
  private awaitsLogin(definition: McpRuntimeDefinition): boolean {
    return usesOAuth(definition) && this.oauth === undefined;
  }

  private beginConnect(
    record: ServerRecord,
    graceUntil?: number,
  ): Promise<void> | undefined {
    if (this.shuttingDown || record.operation !== undefined) return undefined;

    if (this.awaitsLogin(record.definition)) return undefined;

    if (record.timer !== undefined) {
      clearTimeout(record.timer);
      record.timer = undefined;
    }

    record.dropped = false;
    record.generation += 1;
    record.state = record.generation === 1 ? 'connecting' : 'reconnecting';

    const operation: RuntimeOperation = {
      generation: record.generation,
      controller: new AbortController(),
      ...(graceUntil !== undefined && { graceUntil }),
    };

    record.operation = operation;
    const connection = this.connectAndDiscover(record, operation);
    operation.connection = connection;
    this.trackOperation(connection);

    return connection;
  }

  /**
   * Connects `operation`'s client, or resolves `undefined` when it was
   * already fully handled (the operation went stale, or the disconnect
   * callback fired before this client was assigned) — never itself throws
   * after a client is assigned, so the caller's `client` stays accurate for
   * its own catch-block cleanup.
   */
  private async establishConnection(
    record: ServerRecord,
    operation: RuntimeOperation,
  ): Promise<McpRuntimeClient | undefined> {
    let callbackClient: McpRuntimeClient | undefined;
    let pendingDisconnect = false;

    const config = this.clientConfig(record, operation, () => {
      if (callbackClient !== undefined) {
        this.handleDisconnect(record, operation.generation, callbackClient);
      } else {
        pendingDisconnect = true;
      }
    });

    const client = releasingOAuth(
      await this.clientFactory(config),
      operation.oauth,
    );

    callbackClient = client;
    operation.client = client;

    if (!this.isCurrentOperation(record, operation)) {
      closeWithoutWaiting(client);

      return undefined;
    }

    record.client = client;
    record.oauth = operation.oauth;

    if (pendingDisconnect) {
      this.handleDisconnect(record, operation.generation, client);

      return undefined;
    }

    return client;
  }

  private clientConfig(
    record: ServerRecord,
    operation: RuntimeOperation,
    onDisconnect: () => void,
  ):
    | McpServerClientConfig
    | McpStdioServerClientConfig
    | McpMachineServerClientConfig {
    return {
      serverId: record.serverId,
      ...record.definition,
      ...(reportsDiagnostics(record.definition) && {
        onDiagnostic: (text: string) =>
          this.logger.warn(`[${record.serverId}] ${text}`),
      }),
      ...(operation.oauth !== undefined && {
        fetch: operation.oauth.fetch,
        liveProtectedValues: operation.oauth.protectedValues,
      }),
      signal: operation.controller.signal,
      onDisconnect,
    };
  }

  private async connectAndDiscover(
    record: ServerRecord,
    operation: RuntimeOperation,
  ): Promise<void> {
    let client: McpRuntimeClient | undefined;

    try {
      const target = this.oauthTargetOf(record);

      // No await for a server with no OAuth: its client starts in this tick.
      if (
        target !== undefined &&
        !(await this.openOAuth(record, operation, target))
      ) {
        return;
      }

      client = await this.establishConnection(record, operation);

      if (client === undefined) return;

      await this.discoverAndPublish(record, operation, client);
    } catch (error) {
      if (client === undefined) operation.oauth?.dispose();

      if (this.isCurrentOperation(record, operation)) {
        this.failCurrentOperation(
          record,
          operation,
          client,
          this.failureReason(error, client === undefined),
        );
      } else if (client !== undefined) {
        closeWithoutWaiting(client);
      }
    } finally {
      if (record.operation === operation) record.operation = undefined;
    }
  }

  private async discoverAndPublish(
    record: ServerRecord,
    operation: RuntimeOperation,
    client: McpRuntimeClient,
  ): Promise<void> {
    const result = await client.discover({
      signal: operation.controller.signal,
    });

    if (!this.isCurrentClient(record, operation.generation, client)) {
      closeWithoutWaiting(client);

      return;
    }

    this.publishReady(record, operation.generation, client, result);
  }

  private publishReady(
    record: ServerRecord,
    generation: number,
    client: McpRuntimeClient,
    result: McpDiscoveryResult,
  ): void {
    const catalog = this.buildCatalog({ record, generation, client }, result);

    record.catalog = catalog;
    record.rememberedIds = new Set(catalog.entries.keys());
    record.state = 'ready';
    record.unavailableReason = 'source_disconnected';
    // Reaching `ready` starts the clock rather than refunding the budget.
    // A child that initializes, serves discovery, and then exits would
    // otherwise restart the count on every cycle and respawn forever; the
    // refund is decided when the session ends, by how long it lasted.
    record.readyAt = this.now();
    this.scheduleRefresh(record, generation, client);
  }

  private beginRefresh(
    record: ServerRecord,
    generation: number,
    client: McpRuntimeClient,
  ): void {
    if (
      this.shuttingDown ||
      record.operation !== undefined ||
      !this.isCurrentClient(record, generation, client)
    ) {
      return;
    }

    const operation: RuntimeOperation = {
      generation,
      controller: new AbortController(),
      client,
    };

    record.operation = operation;
    this.trackOperation(this.refresh(record, operation, client));
  }

  private trackOperation(operation: Promise<void>): void {
    this.inFlightOperations.add(operation);
    void operation.then(
      () => this.inFlightOperations.delete(operation),
      () => this.inFlightOperations.delete(operation),
    );
  }

  private async refresh(
    record: ServerRecord,
    operation: RuntimeOperation,
    client: McpRuntimeClient,
  ): Promise<void> {
    try {
      const result = await client.discover({
        signal: operation.controller.signal,
      });

      if (!this.isCurrentClient(record, operation.generation, client)) return;

      const catalog = this.buildCatalog(
        { record, generation: operation.generation, client },
        result,
      );

      if (!this.isCurrentClient(record, operation.generation, client)) return;
      record.catalog = catalog;
      record.rememberedIds = new Set(catalog.entries.keys());
      this.scheduleRefresh(record, operation.generation, client);
    } catch {
      if (this.isCurrentClient(record, operation.generation, client)) {
        this.transitionToReconnect(
          record,
          operation.generation,
          client,
          'discovery_failed',
        );
      }
    } finally {
      if (record.operation === operation) record.operation = undefined;
    }
  }

  private buildCatalog(
    connection: ConnectionContext,
    result: McpDiscoveryResult,
  ): RuntimeCatalog {
    const entries = new Map<string, RuntimeCatalogEntry>();

    for (const discovered of result.tools) {
      if (entries.has(discovered.definition.id)) {
        throw new Error('MCP discovery returned a duplicate admitted tool id.');
      }

      const declaration = {
        id: discovered.definition.id,
        description: discovered.definition.description,
        inputSchema: discovered.definition.inputSchema,
      };

      const declarationHash = hashToolDeclaration(declaration);
      entries.set(
        discovered.definition.id,
        Object.freeze({
          declarationHash,
          executor: this.createExecutor(
            connection,
            discovered,
            declarationHash,
          ),
        }),
      );
    }

    return Object.freeze({ entries });
  }

  private createExecutor(
    connection: ConnectionContext,
    discovered: McpDiscoveredTool,
    declarationHash: string,
  ): Tool {
    const { record, generation, client } = connection;
    const definition = discovered.definition;

    return Object.freeze({
      id: definition.id,
      description: definition.description,
      classification: 'unverified',
      inputSchema: definition.inputSchema,
      execute: async (context: ToolContext, args: UnknownRecord) => {
        const current = record.catalog.entries.get(definition.id);

        if (
          this.shuttingDown ||
          record.generation !== generation ||
          record.client !== client ||
          record.state !== 'ready' ||
          current?.declarationHash !== declarationHash
        ) {
          return {
            status: 'error',
            type: 'not_available',
            message: `Tool "${definition.id}" is not available.`,
          } as const;
        }

        const outcome = await executeMcpDispatch(
          context,
          args,
          definition.id,
          discovered.execute,
        );

        if (outcome.disposition === 'reconnect') {
          this.handleDisconnect(record, generation, client);
        }

        return outcome.result;
      },
    });
  }

  private oauthTargetOf(record: ServerRecord): OAuthTarget | undefined {
    const connector = this.oauth;
    const server = this.oauthServerOf(record);

    return connector === undefined || server === undefined
      ? undefined
      : { connector, server };
  }

  /** The server of an entry with `oauth`, as its connector names it. */
  private oauthServerOf(record: ServerRecord): McpOAuthServer | undefined {
    const { definition } = record;

    if (!('oauth' in definition) || definition.oauth === undefined) {
      return undefined;
    }

    return {
      serverId: record.serverId,
      url: definition.url,
      oauth: definition.oauth,
    };
  }

  /** A server that uses an owner Credential (D7). */
  private isOwnerScoped(record: ServerRecord): boolean {
    return (
      this.ownerScoped === 'every' ||
      (this.ownerScoped === 'oauth' && usesOAuth(record.definition))
    );
  }

  /**
   * At the start of an attempt of an owner origin: an owner-scoped server in
   * the state `auth` reconnects only for a changed grant or binding, and the
   * attempt waits for it as {@link reconnectChangedGrants} does. Any other
   * unavailable owner-scoped server gets one reconnect. The attempt waits
   * for it only when the server was ready and dropped since the last connect,
   * and for at most {@link DROPPED_WAIT_MS}: many servers end an idle session.
   * The connects come back, so the caller can keep its attempt gate open until
   * each settles. A ready one whose grant or binding is gone enters `auth`
   * before the attempt builds its catalog.
   */
  async reconnectOwnerScoped(
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<Promise<void>>> {
    const dropped: Array<Promise<void>> = [];

    // `beginConnect` starts nothing at shutdown or while a connect runs.
    const connects = this.records.flatMap((record) => {
      const wasDropped = record.dropped === true;

      const connect =
        this.isOwnerScoped(record) &&
        record.state === 'reconnecting' &&
        record.unavailableReason !== 'auth'
          ? this.beginConnect(record)
          : undefined;

      if (connect === undefined) return [];

      if (wasDropped) dropped.push(connect);

      return [connect];
    });

    const wait =
      dropped.length === 0
        ? undefined
        : settleWithin(Promise.allSettled(dropped), DROPPED_WAIT_MS, signal);

    await Promise.all(this.records.map((record) => this.checkAccess(record)));
    await this.reconnectChangedGrants(signal);
    await wait;

    return connects;
  }

  /** A check that fails leaves the server as it is: each request checks again. */
  private async checkAccess(record: ServerRecord): Promise<void> {
    const { client, generation, oauth } = record;

    if (client === undefined || oauth?.checkAccess === undefined) return;

    await oauth.checkAccess().catch(() => undefined);

    if (oauth.lostAccess()) {
      this.handleDisconnect(record, generation, client);
    }
  }

  /**
   * At the end of an attempt: every connect of an owner-scoped server stops.
   * The record keeps what it saw before the connect, so a changed grant stays
   * pending for the next attempt start.
   */
  stopOwnerScoped(): void {
    for (const record of this.records) {
      const operation = record.operation;

      if (!this.isOwnerScoped(record) || operation === undefined) continue;

      // The cleared operation makes its connect stale: it publishes nothing.
      record.operation = undefined;
      record.state = 'reconnecting';
      operation.controller.abort();

      if (operation.client !== undefined) closeWithoutWaiting(operation.client);
    }
  }

  /**
   * Discovers an OAuth server and reads its grant. `false`: the server is in
   * the state `auth`, or the operation went stale, and nothing connects.
   */
  private async openOAuth(
    record: ServerRecord,
    operation: RuntimeOperation,
    target: OAuthTarget,
  ): Promise<boolean> {
    const opening = await target.connector.open(target.server);

    if (!this.isCurrentOperation(record, operation)) {
      if (opening.kind === 'connection') opening.dispose();

      return false;
    }

    if (opening.kind === 'auth') {
      this.enterAuth(record, opening);

      return false;
    }

    operation.oauth = opening;

    return true;
  }

  /** No usable grant: the tools are withdrawn and no reconnect timer runs. */
  private enterAuth(record: ServerRecord, opening: AuthRecord): void {
    const wasAuth = record.unavailableReason === 'auth';
    record.catalog = EMPTY_CATALOG;
    record.state = 'reconnecting';
    record.unavailableReason = 'auth';
    record.client = undefined;
    record.oauth = undefined;
    this.recordAuth(record, opening, wasAuth);
  }

  private recordAuth(
    record: ServerRecord,
    seen: AuthRecord,
    wasAuth: boolean,
  ): void {
    record.auth = {
      resource: seen.resource,
      fingerprint: seen.fingerprint,
      ...(seen.login !== undefined && { login: seen.login }),
    };

    if (!wasAuth) this.warnNeedsLogin(record);
  }

  /** A lost access records the grant that the failed request used, not the opening's read. */
  private recordLostAccess(
    record: ServerRecord,
    oauth: OAuthConnection,
    wasAuth: boolean,
  ): void {
    const login = oauth.lostLogin?.();

    this.recordAuth(
      record,
      {
        resource: oauth.resource,
        fingerprint: oauth.authFingerprint(),
        ...(login !== undefined && { login }),
      },
      wasAuth,
    );
  }

  private warnNeedsLogin(record: ServerRecord): void {
    // `mcp:login` makes an installation grant, which an owner's server never uses.
    const action =
      this.ownerScoped === undefined
        ? `run mcp:login ${record.serverId}`
        : 'its owner connects it in Stead';

    this.logger.warn(
      `MCP server "${record.serverId}" needs an OAuth login: ${action}`,
    );
  }

  /**
   * At attempt start: reconnects each server in the state `auth` whose grants
   * changed since it failed, all at once, and waits for them for at most the
   * connect deadline, or until `signal` aborts. A reconnect that outlasts the
   * wait goes on and applies to a later attempt. An attempt that starts while
   * it is still within the first attempt's deadline waits for it too, up to
   * that same deadline; after it, no attempt waits for it again. With no
   * server in `auth` this reads nothing.
   */
  async reconnectChangedGrants(signal?: AbortSignal): Promise<void> {
    const connector = this.oauth;

    if (connector === undefined || this.shuttingDown) return;

    const waiting = this.records.filter(
      (record) =>
        record.unavailableReason === 'auth' && record.auth !== undefined,
    );

    const idle = waiting.filter((record) => record.operation === undefined);
    const changed = await this.changedGrants(connector, idle);
    const now = this.now();

    for (const record of changed) {
      void this.beginConnect(record, now + DISCOVERY_DEADLINE_MS);
    }

    const pending = waiting.flatMap((record) => {
      const operation = record.operation;
      const until = operation?.graceUntil;

      return operation?.connection !== undefined &&
        until !== undefined &&
        until > now
        ? [{ connect: operation.connection, until }]
        : [];
    });

    if (pending.length === 0) return;

    await settleWithin(
      Promise.allSettled(pending.map(({ connect }) => connect)),
      Math.max(...pending.map(({ until }) => until)) - now,
      signal,
    );
  }

  /**
   * The servers in `auth` whose grants differ from what they saw. A store
   * failure counts as no change.
   */
  private async changedGrants(
    connector: McpOAuthConnector,
    waiting: ReadonlyArray<ServerRecord>,
  ): Promise<Array<ServerRecord>> {
    try {
      const fingerprints = await Promise.all(
        waiting.map((record) => {
          const server = this.oauthServerOf(record);

          // Only a server with `oauth` can be in `auth` with a record.
          return server === undefined
            ? Promise.resolve(undefined)
            : connector.fingerprint(record.auth?.resource ?? '', server);
        }),
      );

      return waiting.filter((record, index) => {
        const now = fingerprints[index];

        if (record.auth === undefined || now === undefined) return false;

        return now !== record.auth.fingerprint;
      });
    } catch {
      return [];
    }
  }

  private failCurrentOperation(
    record: ServerRecord,
    operation: RuntimeOperation,
    client: McpRuntimeClient | undefined,
    reason: ToolUnavailableReason,
  ): void {
    operation.controller.abort();
    const lost = operation.oauth?.lostAccess() === true;
    const wasAuth = record.unavailableReason === 'auth';
    record.catalog = EMPTY_CATALOG;
    record.state = 'reconnecting';
    record.unavailableReason = lost ? 'auth' : reason;

    if (record.client === client) record.client = undefined;

    if (client !== undefined) closeWithoutWaiting(client);
    this.noteSessionEnded(record);

    if (lost && operation.oauth !== undefined) {
      this.recordLostAccess(record, operation.oauth, wasAuth);
    } else {
      this.scheduleReconnect(record);
    }
  }

  private handleDisconnect(
    record: ServerRecord,
    generation: number,
    client: McpRuntimeClient,
  ): void {
    if (this.shuttingDown) return;

    if (!this.isCurrentClient(record, generation, client)) {
      closeWithoutWaiting(client);

      return;
    }

    this.transitionToReconnect(
      record,
      generation,
      client,
      'source_disconnected',
    );
  }

  private transitionToReconnect(
    record: ServerRecord,
    generation: number,
    client: McpRuntimeClient,
    reason: ToolUnavailableReason,
  ): void {
    if (!this.isCurrentClient(record, generation, client)) return;

    if (record.timer !== undefined) {
      clearTimeout(record.timer);
      record.timer = undefined;
    }

    const oauth = record.oauth;
    const lost = oauth?.lostAccess() === true;
    const wasAuth = record.unavailableReason === 'auth';
    record.catalog = EMPTY_CATALOG;
    record.state = 'reconnecting';
    record.unavailableReason = lost ? 'auth' : reason;
    record.client = undefined;
    record.oauth = undefined;
    record.generation += 1;

    if (record.operation?.client === client) {
      record.operation.controller.abort();
      record.operation = undefined;
    }

    closeWithoutWaiting(client);
    this.noteSessionEnded(record);

    if (lost && oauth !== undefined) {
      this.recordLostAccess(record, oauth, wasAuth);
    } else {
      this.scheduleReconnect(record);
    }
  }

  private scheduleRefresh(
    record: ServerRecord,
    generation: number,
    client: McpRuntimeClient,
  ): void {
    if (
      this.shuttingDown ||
      this.isOwnerScoped(record) ||
      !this.isCurrentClient(record, generation, client)
    ) {
      return;
    }

    if (record.timer !== undefined) clearTimeout(record.timer);
    const delay = this.refreshDelay();

    const timer = setTimeout(() => {
      if (record.timer !== timer) return;
      record.timer = undefined;

      if (!this.isCurrentClient(record, generation, client)) return;
      this.beginRefresh(record, generation, client);
    }, delay);

    record.timer = timer;
  }

  /** The 48-72 minute jittered periodic cadence, shared by refresh and settled retry. */
  private refreshDelay(): number {
    return Math.floor(
      REFRESH_BASE_MS -
        REFRESH_JITTER_MS +
        clampRandom(this.random()) * REFRESH_JITTER_MS * 2,
    );
  }

  /**
   * Refunds the retry budget only to a session that proved itself.
   *
   * A momentary blip after a long healthy run should get the fast ladder
   * again. A child that dies as fast as it starts should not: without this,
   * each brief `ready` reset the counter, the settled state was unreachable,
   * and Stead would respawn a crash-looping server about once a second for as
   * long as it stayed configured.
   */
  private noteSessionEnded(record: ServerRecord): void {
    const readyAt = record.readyAt;
    record.readyAt = undefined;

    if (readyAt === undefined) return;
    record.dropped = true;

    // Remote is untouched by design (D5): reopening a socket is cheap, its
    // backoff is unbounded anyway, and any complete success refunds it.
    if (!restartsProcess(record.definition)) {
      record.reconnectAttempt = 0;

      return;
    }

    if (this.now() - readyAt >= STDIO_STABLE_AFTER_MS) {
      record.reconnectAttempt = 0;
    }
  }

  private scheduleReconnect(record: ServerRecord): void {
    // An owner-scoped server reconnects only at attempt start (D7).
    if (this.isOwnerScoped(record)) return;

    if (this.shuttingDown || record.timer !== undefined) return;

    const generation = record.generation;

    // A settled stdio record stays scheduled, but on the periodic occasion
    // rather than the exponential one: the fast budget is for a momentary
    // blip, and this path is for a condition that outlives it.
    const settled =
      restartsProcess(record.definition) &&
      record.reconnectAttempt >= STDIO_MAX_FAST_ATTEMPTS;

    const delay = settled
      ? this.refreshDelay()
      : Math.floor(
          clampRandom(this.random()) *
            Math.min(
              RECONNECT_CAP_MS,
              RECONNECT_BASE_MS * 2 ** Math.min(record.reconnectAttempt, 1024),
            ),
        );

    record.reconnectAttempt = Math.min(record.reconnectAttempt + 1, 1024);

    const timer = setTimeout(() => {
      if (record.timer !== timer) return;
      record.timer = undefined;

      if (
        this.shuttingDown ||
        record.generation !== generation ||
        record.state !== 'reconnecting'
      ) {
        return;
      }

      void this.beginConnect(record);
    }, delay);

    record.timer = timer;
  }

  private failureReason(
    error: unknown,
    initializeFailed: boolean,
  ): ToolUnavailableReason {
    if (error instanceof McpProtocolUnsupportedError) {
      return 'protocol_unsupported';
    }

    return initializeFailed ? 'source_disconnected' : 'discovery_failed';
  }

  private isCurrentOperation(
    record: ServerRecord,
    operation: RuntimeOperation,
  ): boolean {
    return (
      !this.shuttingDown &&
      record.operation === operation &&
      record.generation === operation.generation
    );
  }

  private isCurrentClient(
    record: ServerRecord,
    generation: number,
    client: McpRuntimeClient,
  ): boolean {
    return (
      !this.shuttingDown &&
      record.generation === generation &&
      record.client === client
    );
  }

  private async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const clients = new Set<McpRuntimeClient>();
    const operations = [...this.inFlightOperations];

    for (const record of this.records) {
      if (record.timer !== undefined) {
        clearTimeout(record.timer);
        record.timer = undefined;
      }

      record.generation += 1;
      record.state = 'closing';
      record.catalog = EMPTY_CATALOG;

      if (record.client !== undefined) clients.add(record.client);

      if (record.operation !== undefined) {
        record.operation.controller.abort();

        if (record.operation.client !== undefined) {
          clients.add(record.operation.client);
        }
      }

      record.client = undefined;
      record.operation = undefined;
    }

    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

    const deadline = new Promise<void>((resolve) => {
      deadlineTimer = setTimeout(resolve, SHUTDOWN_DEADLINE_MS);
    });

    try {
      await Promise.race([
        Promise.allSettled([
          ...operations,
          ...[...clients].map((client) => client.close()),
        ]),
        deadline,
      ]);
    } finally {
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
      this.oauth?.dispose();
    }
  }
}

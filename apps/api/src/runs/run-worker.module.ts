import { Module } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { createFailoverDecision } from '../models/model-failover';
import { PostgresChangeListener } from '../live/change-listener';
import { CompactionModule } from '../compaction/compaction.module';
import { DecisionsModule } from '../decisions/decisions.module';
import { RecencyDigestModule } from '../chats/recency-digest.module';
import { GitStateModule } from '../git-state/git-state.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { MachinesModule } from '../machines/machines.module';
import { MachineConnector } from '../machines/machine-connector.service';
import {
  createWorkspaceOAuthDeps,
  McpRuntimeModule,
  OPERATOR_OAUTH_STORAGE,
  type OperatorOAuthStorage,
} from '../mcp/mcp-runtime.module';
import { OwnerGrantStoreModule } from '../credential-store/credential-store.module';
import {
  OwnerMcpBindings,
  OwnerMcpServers,
} from '../credential-store/mcp-grants';
import { OwnerServerClients } from '../mcp/owner-server-clients';
import { McpRuntimeService } from '../mcp/mcp-runtime.service';
import {
  WorkspaceMcpClients,
  type WorkspaceConnectorDeps,
} from '../mcp/workspace-mcp-clients';
import { MemoryModule } from '../memory/memory.module';
import { ModelsModule } from '../models/models.module';
import { PersonalizationModule } from '../personalization/personalization.module';
import { QueueModule } from '../queue/queue.module';
import { SearchModule } from '../search/search.module';
import { SkillsModule } from '../skills/skills.module';
import { SshTransport } from '../ssh/ssh-transport.service';
import { SystemPromptsModule } from '../system-prompts/system-prompts.module';
import { TitlesModule } from '../titles/titles.module';
import { AttemptContextPreparation } from './execution/attempt-context-preparation.service';
import { AttemptSkillCatalogs } from './execution/attempt-skill-catalogs.service';
import { AttemptStagedContextService } from './execution/attempt-staged-context.service';
import { AttemptGitObservation } from './execution/attempt-git-observation.service';
import { CompactionCheckpoints } from './execution/compaction-checkpoints.service';
import { RunSuspension } from './execution/run-suspension.service';
import { CompactionBoundary } from './execution/compaction-boundary.service';
import { WakeBoundary } from './execution/wake-boundary.service';
import { CompactionTrigger } from './execution/compaction-trigger.service';
import { CompactionCompletion } from './execution/compaction-completion.service';
import { AttemptSettlement } from './execution/attempt-settlement.service';
import { AttemptInstructionFiles } from './execution/attempt-instruction-files.service';
import { AttemptSkillActivation } from './execution/attempt-skill-activation.service';
import { AttemptSystemReads } from './execution/attempt-system-reads.service';
import { AttemptWorkspace } from './execution/attempt-workspace.service';
import { PostTurnWork } from './execution/post-turn-work.service';
import { RunSettlement } from './execution/run-settlement.service';
import {
  RunExecutionService,
  RUN_MODEL_SWITCH_DECISION,
} from './run-execution.service';
import { RunStreamBridgeService } from './run-stream-bridge';
import { RunsModule } from './runs.module';
import { RunQueueModule } from './run-queue.module';
import { RUN_CONTROL_CHANNEL, RUN_CONTROL_LISTENER } from './run-control';
import { RunControlListenerService } from './control/run-control-listener.service';
import { RunsWorkerService } from './execution/runs-worker.service';
import { DYNAMIC_TOOL_EXECUTOR_RESOLVER } from './snapshot-tool-execution';
import { IN_RUN_CONTEXT_PRODUCER } from './in-run-context-items';
import { createInstructionsProducer } from '../instructions/instructions-producer';
import { WorkerHeartbeatService } from '../jobs/worker-heartbeat.service';
import { BashJobRegistry } from '../jobs/bash-job-registry';
import { BashJobRegistryRunStageService } from '../jobs/bash-job-registry-run-stage.service';
import { WorkerShutdownService } from '../jobs/worker-shutdown.service';
import { JobNoticeRunService } from './job-notice-run.service';
import { BashMonitorObserver } from '../jobs/bash-monitor-observer.service';
import { BashMonitorService } from '../jobs/bash-monitor.service';
import { ChatMessageReplyService } from './chat-messages/chat-message-reply.service';
import { ChatMessageReplyWorker } from './chat-messages/chat-message-reply.worker';
import { ChatMessageWriter } from './chat-messages/chat-message-writer.service';
import { MessageRunService } from './chat-messages/message-run.service';
import { MonitorRunService } from './monitor-run.service';
import { ScheduleLookWorker } from './schedules/schedule-look.worker';
import { ScheduleRunService } from './schedules/schedule-run.service';
import { MonitorRegistry, createMonitorSources } from './monitor-registry';
import { MonitorService } from './monitor.service';
import { MONITOR_SOURCES } from './monitor-source';
import { CompactionRunService } from './compaction/compaction-run.service';

/** How the Workspace client sets reach owner grants and bindings. */
export const WORKSPACE_OAUTH_DEPS = Symbol('WORKSPACE_OAUTH_DEPS');

/**
 * RunWorkerModule (#48/#50) — the run EXECUTION side: queue consumers
 * (RunsWorkerService), the transport-agnostic executor, the publish seam
 * (RunDispatchService), and the run-event → UI stream bridge. This is the
 * module the dedicated worker entrypoint (#116) boots; the api process
 * imports it too while consumers are co-located (v0.2).
 *
 * Prompt rendering, tool-catalog composition, and context-item derivation
 * happen here at execution time — SystemPromptsModule, PersonalizationModule,
 * MemoryModule, RecencyDigestModule, and McpRuntimeModule provide the services
 * RunExecutionService needs.
 *
 * Boundary rule: everything queue-shaped lives HERE — callers dispatch runs
 * and read the bridge, and never see queue names or payloads.
 */
@Module({
  imports: [
    QueueModule,
    RunQueueModule,
    ModelsModule,
    CompactionModule,
    DecisionsModule,
    KnowledgeModule,
    SkillsModule,
    TitlesModule,
    RunsModule,
    SearchModule,
    McpRuntimeModule,
    OwnerGrantStoreModule,
    SystemPromptsModule,
    PersonalizationModule,
    MemoryModule,
    RecencyDigestModule,
    MachinesModule,
    GitStateModule,
  ],
  providers: [
    RunExecutionService,
    AttemptStagedContextService,
    AttemptSkillCatalogs,
    AttemptContextPreparation,
    PostTurnWork,
    RunSettlement,
    AttemptWorkspace,
    SshTransport,
    AttemptSystemReads,
    AttemptInstructionFiles,
    AttemptSkillActivation,
    AttemptGitObservation,
    CompactionCheckpoints,
    RunSuspension,
    CompactionBoundary,
    WakeBoundary,
    CompactionTrigger,
    CompactionCompletion,
    AttemptSettlement,
    {
      provide: RUN_MODEL_SWITCH_DECISION,
      inject: [InstanceConfigService],
      useFactory: createFailoverDecision,
    },
    {
      // Built by factory rather than by Nest's own construction so the Machine
      // connector — which only this provider needs — reaches it: a Workspace
      // bound to a Machine resolves its MCP servers there.
      provide: WorkspaceMcpClients,
      inject: [
        McpRuntimeService,
        MachineConnector,
        WORKSPACE_OAUTH_DEPS,
        OwnerServerClients,
      ],
      useFactory: (
        operator: McpRuntimeService,
        connector: MachineConnector,
        oauth: WorkspaceConnectorDeps,
        owner: OwnerServerClients,
      ) =>
        new WorkspaceMcpClients(operator, {
          connector,
          oauth,
          declaredNames: (chatId) => owner.declaredNames(chatId),
        }),
    },
    {
      // The servers an owner declared, with that owner's grant or header value (D9).
      provide: OwnerServerClients,
      inject: [McpRuntimeService, OwnerMcpServers, WORKSPACE_OAUTH_DEPS],
      useFactory: (
        operator: McpRuntimeService,
        servers: OwnerMcpServers,
        oauth: WorkspaceConnectorDeps,
      ) =>
        new OwnerServerClients(operator, {
          declarations: (ownerUserId) => servers.runtimeView(ownerUserId),
          oauth,
          // The same resolver and transport as the Workspace OAuth connections.
          egress: { resolve: oauth.resolve, fetch: oauth.fetch },
        }),
    },
    {
      // A Workspace entry with `oauth` reads the grants and bindings of the Chat's owner (D3).
      provide: WORKSPACE_OAUTH_DEPS,
      inject: [InstanceConfigService, OPERATOR_OAUTH_STORAGE, OwnerMcpBindings],
      useFactory: (
        config: InstanceConfigService,
        storage: OperatorOAuthStorage,
        bindings: OwnerMcpBindings,
      ) => createWorkspaceOAuthDeps(config.config, storage, bindings),
    },
    CompactionRunService,
    RunsWorkerService,
    WorkerHeartbeatService,
    JobNoticeRunService,
    MessageRunService,
    ChatMessageWriter,
    ChatMessageReplyService,
    ChatMessageReplyWorker,
    ScheduleRunService,
    ScheduleLookWorker,
    MonitorRunService,
    BashMonitorService,
    {
      provide: MONITOR_SOURCES,
      inject: [ModuleRef],
      useFactory: createMonitorSources,
    },
    MonitorRegistry,
    MonitorService,
    BashMonitorObserver,
    BashJobRegistryRunStageService,
    BashJobRegistry,
    WorkerShutdownService,
    RunControlListenerService,
    {
      provide: RUN_CONTROL_LISTENER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new PostgresChangeListener(config, RUN_CONTROL_CHANNEL),
    },
    RunStreamBridgeService,
    {
      provide: DYNAMIC_TOOL_EXECUTOR_RESOLVER,
      useExisting: McpRuntimeService,
    },
    // The producer that loads per-directory instruction files into a Run's
    // context. Stateless: each attempt's triggers and seen keys live in the
    // state it returns from `beginAttempt`.
    {
      provide: IN_RUN_CONTEXT_PRODUCER,
      useValue: createInstructionsProducer(),
    },
  ],
  exports: [
    RunQueueModule,
    RunStreamBridgeService,
    MonitorRunService,
    BashMonitorService,
    MonitorRegistry,
    MonitorService,
  ],
})
export class RunWorkerModule {}

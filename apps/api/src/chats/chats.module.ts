import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GitStateModule } from '../git-state/git-state.module';
import { MachinesModule } from '../machines/machines.module';
import { MediaModule } from '../media/media.module';
import { ModelsModule } from '../models/models.module';
import { ProjectsModule } from '../projects/projects.module';
import { RunWorkerModule } from '../runs/run-worker.module';
import { RunsModule } from '../runs/runs.module';
import { SearchModule } from '../search/search.module';
import { TitlesModule } from '../titles/titles.module';
import { WorkspaceEntryAdmission } from '../tools/workspace-entry-admission';
import { ChatCommandsService } from './commands/chat-commands.service';
import { ChatGitStateController } from './chat-git-state.controller';
import { ChatGitStateService } from './inspection/chat-git-state.service';
import { PendingChatDeliveries } from './pending-chat-deliveries';
import { ChatDeliveriesController } from './chat-deliveries.controller';
import { ChatDeliveriesService } from './deliveries/chat-deliveries.service';
import { ChatJobsController } from './chat-jobs.controller';
import { ChatMessageBodiesController } from './chat-message-bodies.controller';
import { ChatMonitorsController } from './chat-monitors.controller';
import { ChatJobsService } from './inspection/chat-jobs.service';
import { ChatMessageBodiesService } from './inspection/chat-message-bodies.service';
import { ChatCreationLock } from './creation/chat-creation-lock';
import { ChatCreationController } from './chat-creation.controller';
import { ChatCreationService } from './creation/chat-creation.service';
import { ChatCreationWorkspace } from './creation/chat-creation-workspace';
import { ChatLoopService } from './admission/chat-loop.service';
import { FollowUpAdmissionService } from './follow-up/follow-up-admission.service';
import { ChatsController } from './chats.controller';
import { ChatsService } from './management/chats.service';
import { MeRunsController } from './me-runs.controller';
import { SharedChatsController } from './shared-chats.controller';
import { SkillMentionsController } from './skill-mentions.controller';
import { SkillMentionsService } from './inspection/skill-mentions.service';

// HTTP endpoints are safe to expose only because SessionAuthGuard derives the tenant
// identity from a verified session. Controllers must never accept ownerUserId from
// client input; that would recreate the #61 tenant-impersonation IDOR.
//
// Boundary: chats owns the turn (validate, persist message + run); everything
// run-execution-shaped — prompt rendering, tool-catalog composition, context-item
// derivation, compaction, titling, and the policy engine — comes from
// RunWorkerModule and runs at execution time.
@Module({
  imports: [
    AuthModule,
    GitStateModule,
    MachinesModule,
    MediaModule,
    ModelsModule,
    ProjectsModule,
    RunsModule,
    SearchModule,
    RunWorkerModule,
    TitlesModule,
  ],
  controllers: [
    ChatsController,
    ChatDeliveriesController,
    ChatJobsController,
    ChatMessageBodiesController,
    ChatMonitorsController,
    ChatCreationController,
    ChatGitStateController,
    MeRunsController,
    SharedChatsController,
    SkillMentionsController,
  ],
  providers: [
    ChatsService,
    ChatGitStateService,
    SkillMentionsService,
    ChatDeliveriesService,
    PendingChatDeliveries,
    ChatJobsService,
    ChatMessageBodiesService,
    ChatLoopService,
    ChatCommandsService,
    FollowUpAdmissionService,
    ChatCreationLock,
    ChatCreationService,
    ChatCreationWorkspace,
    WorkspaceEntryAdmission,
  ],
  exports: [ChatsService, PendingChatDeliveries],
})
export class ChatsModule {}

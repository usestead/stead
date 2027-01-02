import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { MachineProtocolError } from '@workspace/machine-protocol';
import { isMentionableSkillName } from '@workspace/runtime-safety';

import { type Chat } from '../../db/schema';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { MachineConnector } from '../../machines/machine-connector.service';
import { MachineUnavailableError } from '../../machines/machine-session-errors';
import { machineEnvelope } from '../../runs/machine-attempt';
import {
  boundMachineRoot,
  rootDetachReason,
  verifyMachineRoot,
  type BoundMachineRoot,
} from '../../runs/machine-root-check';
import { snapshotMachineSkillSources } from '../../skills/machine-skill-sources';
import {
  SkillCatalog,
  type SkillCatalogEntry,
  type SkillCatalogFileSystem,
} from '../../skills/skill-catalog';
import { workspaceSkillSources } from '../../skills/workspace-skill-sources';
import { TOOL_PERMISSION_POLICY } from '../../tools/permission-policy.module';
import { OWNER_ROUTE, type CompiledPolicy } from '../../tools/permissions';
import {
  type SkillMentionCollectionResponse,
  type SkillMentionResponse,
} from '../dto/skill-mentions.dto';
import { ChatsService } from '../management/chats.service';

/** Bound on the whole Machine work of one request, the connect included. */
const MACHINE_DEADLINE_MS = 10_000;

/** What a list takes from the Workspace. */
type WorkspaceRead = {
  /** The sources to compose after the operator sources. */
  readonly sources: ReadonlyArray<string>;
  /** The snapshot that holds these sources. */
  readonly fileSystem?: SkillCatalogFileSystem;
  /** Whether each source that exists was read to its end. */
  readonly complete: boolean;
};

/** No Workspace, or one that a Run detaches or has no skill source for. */
const NO_WORKSPACE: WorkspaceRead = { sources: [], complete: true };

/** A bound root that passed every check that needs no Machine. */
type AdmittedRoot = {
  readonly root: string;
  readonly machineName: string;
  readonly bound: BoundMachineRoot;
};

type MachineRequests = Pick<MachineConnector, 'request'>;

/**
 * The skills an explicit mention can load (openspec `agent-skills`). It
 * composes the catalog of a Run without one: the same sources, the same
 * precedence, and the same checks of the Workspace root. The answer holds no
 * path and no diagnostic, and neither reaches a log from here.
 */
@Injectable()
export class SkillMentionsService {
  constructor(
    @Inject(ChatsService)
    private readonly chats: Pick<ChatsService, 'getChatById'>,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: Pick<InstanceConfigService, 'config'>,
    @Inject(TOOL_PERMISSION_POLICY)
    private readonly policy: CompiledPolicy,
    @Inject(MachineConnector)
    private readonly connector: Pick<
      MachineConnector,
      'enabled' | 'isConfigured' | 'request'
    >,
  ) {}

  async list(
    ownerUserId: string,
    chatId: string | undefined,
  ): Promise<SkillMentionCollectionResponse> {
    const chat =
      chatId === undefined
        ? undefined
        : await this.ownedChat(chatId, ownerUserId);

    // A mention loads a skill through `read`, so without it none loads.
    if (!this.instanceConfig.config.tools.allowed.includes('read'))
      return { items: [], complete: true };

    const admitted = chat === undefined ? undefined : this.admittedRoot(chat);

    const workspace =
      admitted === undefined
        ? NO_WORKSPACE
        : await this.readWorkspace(admitted);

    const snapshot = new SkillCatalog(
      this.instanceConfig.config.skills.directories,
      workspace.fileSystem,
    ).getSnapshot(workspace.sources);

    return {
      items: mentionable(snapshot.entries, workspace.sources),
      // An unavailable operator source leaves the whole catalog empty.
      complete: workspace.complete && snapshot.available,
    };
  }

  private async ownedChat(chatId: string, ownerUserId: string): Promise<Chat> {
    const chat = await this.chats.getChatById(chatId, ownerUserId);

    if (chat === undefined)
      throw new NotFoundException(`Chat ${chatId} not found`);

    return chat;
  }

  /**
   * The bound root, unless a Run in the `default` mode would detach it. A
   * `bypass` Run keeps a root that the rules reject. The mode is a choice for
   * each send, so the list leaves the skills of such a root out.
   */
  private admittedRoot(chat: Chat): AdmittedRoot | undefined {
    const { workspaceRoot: root, workspaceExecutorId: machineName } = chat;

    if (root === null || machineName === null) return undefined;

    if (!this.connector.enabled() || !this.connector.isConfigured(machineName))
      return undefined;
    const bound = boundMachineRoot(root, machineName);

    if (bound === undefined) return undefined;

    const reason = rootDetachReason(
      {
        root,
        mode: OWNER_ROUTE,
        toolAllowlist: this.instanceConfig.config.tools.allowed,
        permissionPolicy: this.policy,
      },
      bound,
    );

    return reason === undefined ? { root, machineName, bound } : undefined;
  }

  /** The Workspace sources as a Run reads them, within one deadline. */
  private async readWorkspace(admitted: AdmittedRoot): Promise<WorkspaceRead> {
    const { root, machineName, bound } = admitted;
    const deadline = AbortSignal.timeout(MACHINE_DEADLINE_MS);
    const machine = withDeadline(this.connector, deadline);

    const found = await verifyMachineRoot({
      connector: machine,
      machineName,
      bound,
      envelope: machineEnvelope({}),
      signal: deadline,
      refused: () => undefined,
    });

    if (found.verdict === 'unavailable')
      return { sources: [], complete: false };

    if (found.verdict === 'detach') return NO_WORKSPACE;

    const sources = await snapshotMachineSkillSources({
      root,
      request: (method, params, options) =>
        machine.request(machineName, method, params, options),
      signal: deadline,
    });

    // A bare root from before Machine locators has no skill source in a Run.
    if (sources === undefined) return NO_WORKSPACE;

    return {
      sources: workspaceSkillSources(root),
      fileSystem: sources.fileSystem,
      complete: sources.complete,
    };
  }
}

/** The entries a mention loads, without a path or a diagnostic. */
function mentionable(
  entries: ReadonlyArray<SkillCatalogEntry>,
  workspaceSources: ReadonlyArray<string>,
): Array<SkillMentionResponse> {
  return entries.flatMap(
    ({ name, description, available, sourceDirectory }) => {
      // A package named `5` is valid, but `$5` is a quantity and never loads it.
      if (!available || description === null || !isMentionableSkillName(name))
        return [];

      const fromWorkspace =
        sourceDirectory !== null && workspaceSources.includes(sourceDirectory);

      return [
        { name, description, origin: fromWorkspace ? 'workspace' : 'operator' },
      ];
    },
  );
}

/**
 * The connector with every request bounded by `deadline`. The connector does
 * not watch a signal while it opens a session, which can take 30 seconds. Any
 * failure but the daemon's own refusal means that the Machine did not answer.
 */
function withDeadline(
  connector: MachineRequests,
  deadline: AbortSignal,
): MachineRequests {
  return {
    request: async (name, method, params, options) => {
      try {
        return await unlessAborted(
          connector.request(name, method, params, options),
          deadline,
        );
      } catch (error) {
        if (error instanceof MachineProtocolError) throw error;

        throw new MachineUnavailableError(
          name,
          'unreachable',
          false,
          'The Machine did not answer.',
        );
      }
    },
  };
}

/** `work`, or a rejection when `signal` aborts. A later result is dropped. */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Error('The deadline ended the request.'));

    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

import type { AcceptedTurnPlacement } from '../../chats/accepted-turn-parts.repository';
import type { MessagePart } from '../../chats/context-builder';
import type { AuthoredContextItemPart } from '../../chats/context-item';
import {
  createToolAvailabilityItem,
  deriveToolAvailabilityPayload,
  deriveToolAvailabilityPayloadFromStates,
} from '../../chats/context-item-producers';
import type {
  Chat,
  Run,
  TurnServerAvailabilityEntry,
  TurnToolAvailabilityEntry,
} from '../../db/schema';
import type { WorkspaceMcpServerState } from '../../mcp/owner-server-clients';
import type { StagedMessageArtifact } from '../chat-messages/chat-message-context';
import type { AttemptToolCatalog } from '../context/effective-context-resolver';
import type { WorkspaceWrites } from '../run-execution.service';
import type { CompletedRunWithTrigger } from '../runs-repository';
import {
  serverEntries,
  serverTransitions,
  withServerTransitions,
} from './server-availability';

export type WorkspaceStagedContext = {
  readonly parts: Array<MessagePart>;
  readonly writes?: WorkspaceWrites;
};

export type AttemptStagedContext = {
  stagedParts: Array<MessagePart>;
  placement: AcceptedTurnPlacement;
  /** Whether the dispatch drops the stored model-switch items before storing. */
  removesModelSwitch: boolean;
  /** The server entries the dispatch adds to the availability record (F5). */
  serverAvailability: Array<TurnServerAvailabilityEntry>;
  /** The full bodies the dispatch stores for its `chat-message` items. */
  messageArtifacts: Array<StagedMessageArtifact>;

  skillCatalogNoticeTold?: NonNullable<Chat['skillCatalogTold']>;
  workspaceWrites?: WorkspaceWrites;
};

/** The turns an attempt's staged items are judged against. */
export type DisclosureBaseline = {
  /** This Run's availability record, written once an attempt dispatched. */
  readonly ownAvailability: Run['turnToolAvailability'];
  /** `usage.modelId` of the latest prior reply in the Chat (design D5). */
  readonly previousReplyModelId: string | undefined;
  /** The most recent dispatched predecessor turn (design D11). */
  readonly previousDispatched: CompletedRunWithTrigger | undefined;
  /** Whether an earlier Run of this same turn dispatched (turn-actions D8). */
  readonly priorTurnDispatched: boolean;
  /** Whether this turn opens a new disclosure epoch (design D7). */
  readonly startsEpoch: boolean;
};

/** The availability reminder, and the server entries its record stores (F5). */
export type AttemptAvailability = {
  item: AuthoredContextItemPart | undefined;
  entries: Array<TurnServerAvailabilityEntry>;
};

type AvailabilityBaseline = {
  readonly baseline: Pick<
    DisclosureBaseline,
    'ownAvailability' | 'startsEpoch'
  > & {
    readonly previousDispatched:
      | { readonly run: Pick<Run, 'turnToolAvailability'> }
      | undefined;
  };
  readonly afterPublication: boolean;
};

/** The record of the last dispatched turn, and the one a reminder compares with. */
function comparedRecords({ baseline, afterPublication }: AvailabilityBaseline) {
  const { ownAvailability, previousDispatched, startsEpoch } = baseline;
  const stored = previousDispatched?.run.turnToolAvailability ?? undefined;
  let previous: Array<TurnToolAvailabilityEntry> | undefined;

  if (ownAvailability !== null && !afterPublication) {
    previous = ownAvailability;
  } else if (!startsEpoch) {
    previous = stored;
  }

  return { stored, previous };
}

/**
 * The availability reminder this attempt stages. A retry after a dispatch
 * compares against the record that dispatch stored, so a reminder names only
 * what changed since; a checkpoint this attempt published starts a new epoch,
 * judged as any first dispatch is.
 */
export function deriveAttemptAvailabilityItem(
  input: AvailabilityBaseline & {
    runId: string;
    manifest: AttemptToolCatalog['availabilityManifest'];
    servers: ReadonlyArray<WorkspaceMcpServerState>;
  },
): AttemptAvailability {
  const { stored, previous } = comparedRecords(input);

  const payload =
    previous === undefined
      ? deriveToolAvailabilityPayload({ current: input.manifest })
      : deriveToolAvailabilityPayloadFromStates({
          current: input.manifest,
          previous: previous.filter((entry) => 'id' in entry),
        });

  const entries = serverEntries({
    servers: input.servers,
    toolIds: input.manifest.entries.map(({ id }) => id),
    recorded: input.baseline.ownAvailability ?? stored,
  });

  const disclosed = withServerTransitions(
    payload,
    serverTransitions({ entries, servers: input.servers, previous }),
    previous === undefined,
  );

  return {
    entries,
    item:
      disclosed === null
        ? undefined
        : createToolAvailabilityItem({
            runId: input.runId,
            payload: disclosed,
          }),
  };
}

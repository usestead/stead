/**
 * The checks that decide whether a stored Workspace root is still usable on its
 * Machine. A Run attempt and the owner route that lists a Chat's skills share
 * them, so the list never holds a Workspace a Run would detach.
 */

import type { FsStatResult } from '@workspace/machine-protocol';

import { type WorkspaceDetachReason } from '../chats/workspace-binding';
import {
  formatMachineLocator,
  parseMachineLocator,
} from '../locators/machine-locator';
import { type MachineConnector } from '../machines/machine-connector.service';
import { readFsStatResult } from '../machines/machine-results';
import { type MachineRequestEnvelope } from '../machines/machine-session';
import { MachineUnavailableError } from '../machines/machine-session-errors';
import {
  type AdmissionMode,
  type CompiledPolicy,
  decidePermission,
  evaluateCanonicalWithRejectTexts,
} from '../tools/permissions';

/** The absolute path and canonical locator a stored root names on a Machine. */
export type BoundMachineRoot = {
  readonly path: string;
  readonly locator: string;
};

/** The place a stored root names on `machineName`, or `undefined` elsewhere. */
export function boundMachineRoot(
  root: string,
  machineName: string,
): BoundMachineRoot | undefined {
  const parsed = parseMachineLocator(root);

  if (parsed.kind === 'path') {
    if (parsed.name !== machineName) return undefined;
    const locator = formatMachineLocator(parsed.name, parsed.path);

    return locator === undefined ? undefined : { path: parsed.path, locator };
  }

  // A root stored before the canonical format is a bare absolute path on the
  // Machine the binding names (history replay).
  if (!root.startsWith('/') || root.startsWith('//')) return undefined;
  const locator = formatMachineLocator(machineName, root);

  return locator === undefined ? undefined : { path: root, locator };
}

/** One `enter_workspace` call over `path`, for a permission text. */
function workspaceEntryCall(path: string) {
  return { toolId: 'enter_workspace', args: { path } };
}

/**
 * The operator gates of a bound root: `enter_workspace` must be allowlisted,
 * and the saved policy must allow the root (design D7). Both re-checks decide
 * on the canonical locator and keep a reject's effect in every spelling of the
 * same path: the root's decoded absolute path, and the stored text when it
 * differs (a bare legacy root, another percent spelling).
 */
export function rootDetachReason(
  params: {
    /** The root as the Chat stores it. */
    readonly root: string;
    readonly mode: AdmissionMode;
    readonly toolAllowlist: ReadonlyArray<string>;
    readonly permissionPolicy: CompiledPolicy;
  },
  bound: BoundMachineRoot,
): WorkspaceDetachReason | undefined {
  if (!params.toolAllowlist.includes('enter_workspace'))
    return 'tool_not_allowed';

  const rejectTexts = [workspaceEntryCall(bound.path)];

  if (params.root !== bound.path && params.root !== bound.locator)
    rejectTexts.push(workspaceEntryCall(params.root));

  const decision = decidePermission(
    params.permissionPolicy,
    params.mode,
    (evaluate) =>
      evaluateCanonicalWithRejectTexts(evaluate, {
        canonical: workspaceEntryCall(bound.locator),
        rejectTexts,
      }),
  );

  return decision.decision === 'allow' ? undefined : 'permission_rejected';
}

/** What a root check found. */
export type MachineRootVerdict =
  | { readonly verdict: 'keep' }
  | { readonly verdict: 'unavailable' }
  | { readonly verdict: 'detach'; readonly reason: WorkspaceDetachReason };

/** The Machine a root is verified on, and how its one request is sent. */
export type MachineRootProbe = {
  readonly connector: Pick<MachineConnector, 'request'>;
  readonly machineName: string;
  readonly bound: BoundMachineRoot;
  readonly envelope: MachineRequestEnvelope;
  readonly signal?: AbortSignal;
  /** Called when the Machine answers the check with a refusal. */
  readonly refused: () => void;
};

/**
 * Whether the root is still a directory at the same real path on its Machine.
 * A root that became a link to another place is a moved root: the operator
 * gates decided the bound path, not the place behind the link.
 */
export async function verifyMachineRoot(
  params: MachineRootProbe,
): Promise<MachineRootVerdict> {
  const probe = await probeMachineRoot(params);

  if (probe.verdict !== 'probed') return probe;

  if (probe.stat === undefined || probe.stat.kind !== 'directory') {
    return { verdict: 'detach', reason: 'root_missing' };
  }

  const canonical =
    probe.stat.realPath === undefined
      ? undefined
      : formatMachineLocator(params.machineName, probe.stat.realPath);

  // A Machine that reports no real path (or a path this locator grammar cannot
  // spell) is not the bound root either: both detach as a moved root.
  return canonical === params.bound.locator
    ? { verdict: 'keep' }
    : { verdict: 'detach', reason: 'root_moved' };
}

/**
 * One `fs.stat` of a bound Machine root. A lost session is its own verdict,
 * never a missing root: a Machine that went away must not detach a binding its
 * Chat would still have on its return.
 */
async function probeMachineRoot(
  params: MachineRootProbe,
): Promise<
  | { readonly verdict: 'probed'; readonly stat: FsStatResult | undefined }
  | Exclude<MachineRootVerdict, { readonly verdict: 'keep' }>
> {
  try {
    return {
      verdict: 'probed',
      stat: readFsStatResult(
        await params.connector.request(
          params.machineName,
          'fs.stat',
          { envelope: params.envelope, path: params.bound.path },
          { signal: params.signal },
        ),
      ),
    };
  } catch (error) {
    if (error instanceof MachineUnavailableError) {
      return { verdict: 'unavailable' };
    }

    // A daemon refusal — the path is no longer registered, the budget ran out —
    // leaves nothing this Chat can address, exactly as a root that is gone does.
    params.refused();

    return { verdict: 'detach', reason: 'root_missing' };
  }
}

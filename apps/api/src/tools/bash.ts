import { Logger } from '@nestjs/common';
import { hostCapabilityTool } from './host-capability';
import { z } from 'zod';
import { reconcileArtifactFiles } from './artifacts/host-files';
import { executeSshBash, sshBashResolution } from './ssh';
import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import { bashMonitorRefusal, renderBashText } from './bash-result';
import { type Tool, type ToolContext, type ToolResult } from './types';
import { admitPinnedTarget, workspacePinDenied } from './workspace';
import { bashAdmission } from './bash/bash-admission';
import { managedEnvironmentRefusal } from '../jobs/bash-contract';
import { cancelledBeforeExecution } from './cancelled-before-execution';
import { BASH_SETTLEMENT_GRACE_MS } from './bash-limits';
import {
  bashPlacement,
  bashTarget,
  type BashInput,
  type BashRoute,
} from './bash-target';

const logger = new Logger('BashTool');

const REMOTE_BACKGROUND_REFUSAL =
  'async and unlimited are supported only for bash commands on the Stead host.';

/**
 * The daemon owns process execution on both host and configured Machines.
 */
async function runDaemonBash(
  context: ToolContext,
  routed: Extract<BashRoute, { target: 'host' | 'machine' }>,
): Promise<ToolResult> {
  if (context.bashJobs === undefined)
    return {
      status: 'error',
      type: 'executor_unavailable',
      message: 'Machine job authority is unavailable.',
    };

  // Repair the Chat's artifact files before this command can open them. They
  // live on the host, so a command on another Machine cannot open them. A
  // failed reconcile leaves them as they were (tool-result-artifacts D10).
  if (routed.target === 'host' && context.artifactHostFiles === true) {
    await reconcileArtifactFiles(context).catch((error: unknown) => {
      logger.warn(`Artifact file reconcile failed: ${String(error)}`);
    });

    // The Run may already report this call as cancelled; do not start it.
    if (context.abortSignal?.aborted) return cancelledBeforeExecution('bash');
  }

  return context.bashJobs.run(context, routed.machine, routed.input);
}

function backgroundRefusal(
  routed: BashRoute,
  input: BashInput,
): ToolResult | undefined {
  if (input.async === undefined && input.unlimited === undefined)
    return undefined;

  if (routed.target !== 'ssh') return undefined;

  return {
    status: 'error',
    type: 'invalid_input',
    message: REMOTE_BACKGROUND_REFUSAL,
  };
}

/** `bash -c` takes the command as a process argument, which cannot hold NUL. */
function nulCommandRefusal(command: string): ToolResult | undefined {
  if (!command.includes('\0')) return undefined;

  return {
    status: 'error',
    type: 'invalid_input',
    message: 'The command must not contain NUL. No process started.',
  };
}

export const bashTool: Tool<BashInput> = hostCapabilityTool({
  id: 'bash',
  classification: 'execute_code',
  spill: 'tool',
  description: loadPackagedToolDescription('bash'),
  inputSchema: z.strictObject({
    command: z.string().min(1),
    cwd: z.string().optional(),
    env: z.record(z.string(), z.string()).optional(),
    async: z.boolean().optional(),
    unlimited: z.boolean().optional(),
    monitor: z.boolean().optional(),
  }),
  admission: { ...bashAdmission, resolution: sshBashResolution },
  renderText: renderBashText,
  placement: bashPlacement,
  // A host command yields to an interrupt by moving to a job; every other
  // target is stopped.
  interruptFate: (args, context) =>
    bashPlacement(args, context) === 'host' ? 'background' : 'cancel',
  settlementGraceMs: BASH_SETTLEMENT_GRACE_MS,
  unknownOutcomeMessage:
    'Command outcome could not be established; inspect the workspace before retrying. The attempt will not be replayed automatically.',
  execute: async (context, input): Promise<ToolResult> => {
    if (input.monitor === true && input.async !== true)
      return bashMonitorRefusal('requires-async');

    // Its progress would start a Run of the owner's origin (scheduled-runs D7).
    if (input.monitor === true && context.jobSettings?.origin === 'schedule')
      return bashMonitorRefusal('not-allowed');

    const routed = bashTarget(context, input);

    if ('status' in routed) return routed;
    const refused = backgroundRefusal(routed, input);

    if (refused !== undefined) return refused;

    if (input.unlimited === true && context.allowUnlimitedJobs !== true)
      return {
        status: 'error',
        type: 'invalid_input',
        message:
          'tools.jobs.allowUnlimited is false; unlimited jobs are not allowed.',
      };

    if (routed.target === 'ssh') {
      if (context.workspace?.pin != null) return workspacePinDenied();

      return executeSshBash(context, routed.input);
    }

    const pinRefusal = await admitPinnedTarget(context, routed.machine);

    if (pinRefusal !== undefined) return pinRefusal;

    // Before the attempt is recorded: the daemon refuses a managed name too, but
    // the Machine boundary reports that refusal without naming the variable.
    return (
      nulCommandRefusal(input.command) ??
      managedEnvironmentRefusal(input.env) ??
      runDaemonBash(context, routed)
    );
  },
});

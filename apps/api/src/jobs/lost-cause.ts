import { LostCause } from '@workspace/machine-protocol';

import { loadPackagedTemplate } from '../prompts/template-engine';

const renderLostJobOutcome = loadPackagedTemplate<{ readonly cause: string }>(
  __dirname,
  'lost-job-outcome',
);

export function lostCause(cause: LostCause): string {
  if (cause === LostCause.MACHINE_REBOOTED) return 'machine_rebooted';

  if (cause === LostCause.CANCEL_UNPROVED) return 'stop_unproved';

  if (cause === LostCause.DAEMON_RESTARTED) return 'daemon_restarted';

  return 'unspecified';
}

/** The same cause in the message of a tool result. */
export function lostCauseText(cause: LostCause): string {
  if (cause === LostCause.MACHINE_REBOOTED) return 'Machine rebooted';

  if (cause === LostCause.CANCEL_UNPROVED) return 'stop not proved';

  if (cause === LostCause.DAEMON_RESTARTED) return 'daemon restarted';

  return 'it ended without a result, for an unknown reason';
}

const STORED_CAUSE_TEXT = new Map([
  ['daemon_restarted', 'the Machine daemon restarted'],
  ['machine_rebooted', 'the Machine rebooted'],
  ['stop_unproved', 'the stop was not proved'],
]);

/** The line about a stored cause in the record of a lost job. */
export function lostJobOutcome(storedCause: string | undefined): string {
  return renderLostJobOutcome({
    cause:
      STORED_CAUSE_TEXT.get(storedCause ?? '') ??
      'the job ended without a result, for an unknown reason',
  });
}

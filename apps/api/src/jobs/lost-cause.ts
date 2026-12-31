import { LostCause } from '@workspace/machine-protocol';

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

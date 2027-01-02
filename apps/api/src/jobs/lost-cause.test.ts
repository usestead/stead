import { LostCause } from '@workspace/machine-protocol';

import { lostCause, lostCauseText } from './lost-cause';

it.each([
  [LostCause.DAEMON_RESTARTED, 'daemon_restarted', 'daemon restarted'],
  [LostCause.MACHINE_REBOOTED, 'machine_rebooted', 'Machine rebooted'],
  [LostCause.CANCEL_UNPROVED, 'stop_unproved', 'stop not proved'],
  [
    LostCause.UNSPECIFIED,
    'unspecified',
    'it ended without a result, for an unknown reason',
  ],
])('names the lost cause %s', (cause, stored, text) => {
  expect(lostCause(cause)).toBe(stored);
  expect(lostCauseText(cause)).toBe(text);
});

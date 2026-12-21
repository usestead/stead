import { describe, expect, it } from 'vitest';

import {
  isPermissionRejectionReason,
  permissionFromPayload,
} from './run-event-payload';

describe('the owner_server_allow decision in stored payloads', () => {
  const decision = {
    policyId: 'policy',
    decision: 'allow',
    reason: 'owner_server_allow',
    reference: null,
  };

  it('reads back as an allow', () => {
    expect(permissionFromPayload({ permission: decision })).toEqual(decision);
  });

  it('is no rejection reason', () => {
    expect(isPermissionRejectionReason('owner_server_allow')).toBe(false);
    expect(
      permissionFromPayload({
        permission: { ...decision, decision: 'reject' },
      }),
    ).toBeUndefined();
  });
});

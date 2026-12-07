import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';

import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { AdministrationAccessGuard } from './administration-access.guard';
import { AuthContext } from './auth-context';

const guard = new AdministrationAccessGuard({
  config: { ...BUILT_IN_DEFAULTS, adminUserIds: ['listed'] },
});

describe('AdministrationAccessGuard', () => {
  it('admits a listed authenticated session', () => {
    const request = { authContext: new AuthContext('listed', 'session') };
    expect(guard.canActivate(new ExecutionContextHost([request]))).toBe(true);
  });

  it('does not trust caller-supplied identity', () => {
    const request = {
      authContext: new AuthContext('unlisted', 'session'),
      body: { userId: 'listed' },
    };

    expect(() =>
      guard.canActivate(new ExecutionContextHost([request])),
    ).toThrow(ForbiddenException);
  });

  it('rejects a partial session and an absent session', () => {
    for (const authContext of [new AuthContext('listed', ''), undefined]) {
      expect(() =>
        guard.canActivate(new ExecutionContextHost([{ authContext }])),
      ).toThrow(UnauthorizedException);
    }
  });
});

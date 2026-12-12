import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import * as Sentry from '@sentry/nestjs';
import {
  SessionAuthGuard,
  type SessionAuthReflector,
} from './session-auth.guard';
import type { AuthService } from './auth.service';

vi.mock('@sentry/nestjs', () => ({ setUser: vi.fn() }));

describe('SessionAuthGuard', () => {
  function makeGuard(
    validateToken = vi.fn<AuthService['validateToken']>(),
    isPublic = false,
  ) {
    const authService = { validateToken };

    const reflector: SessionAuthReflector = {
      getAllAndOverride: vi.fn().mockReturnValue(isPublic),
    };

    return {
      guard: new SessionAuthGuard(authService, reflector),
      authService,
    };
  }

  it('reads Authorization Bearer before the HttpOnly cookie and attaches AuthContext', async () => {
    const { guard, authService } = makeGuard(
      vi.fn().mockResolvedValue({ userId: 'user-1', sessionId: 'session-1' }),
    );

    const request = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {
        authorization: 'Bearer bearer-token',
        cookie: 'stead_session=cookie-token',
      },
    };

    await expect(
      guard.canActivate(new ExecutionContextHost([request])),
    ).resolves.toBe(true);

    expect(authService.validateToken.mock.calls).toContainEqual([
      'bearer-token',
      { ip: '127.0.0.1', userAgent: undefined },
    ]);
    expect(request).toHaveProperty('authContext', {
      userId: 'user-1',
      sessionId: 'session-1',
    });
    // Error and trace events of this request name the user by opaque id only.
    expect(Sentry.setUser).toHaveBeenCalledWith({ id: 'user-1' });
  });

  it('accepts a case-insensitive scheme and repeated whitespace (RFC 6750)', async () => {
    const { guard, authService } = makeGuard(
      vi.fn().mockResolvedValue({ userId: 'user-1', sessionId: 'session-1' }),
    );

    const request = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: { authorization: 'bearer    spaced-token' },
    };

    await expect(
      guard.canActivate(new ExecutionContextHost([request])),
    ).resolves.toBe(true);
    expect(authService.validateToken).toHaveBeenCalledWith('spaced-token', {
      ip: '127.0.0.1',
      userAgent: undefined,
    });
  });

  it('falls back to the HttpOnly cookie when no bearer token is present', async () => {
    const { guard, authService } = makeGuard(
      vi.fn().mockResolvedValue({ userId: 'user-1', sessionId: 'session-1' }),
    );

    const request = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {
        cookie: 'theme=dark; stead_session=cookie-token',
      },
    };

    await expect(
      guard.canActivate(new ExecutionContextHost([request])),
    ).resolves.toBe(true);

    expect(authService.validateToken).toHaveBeenCalledWith('cookie-token', {
      ip: '127.0.0.1',
      userAgent: undefined,
    });
  });

  it('rejects a stale browser owner before attaching authenticated context', async () => {
    const { guard } = makeGuard(
      vi.fn().mockResolvedValue({ userId: 'owner-b', sessionId: 'session-b' }),
    );

    const request = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {
        cookie: 'stead_session=token-b',
        'x-stead-expected-owner': 'owner-a',
      },
    };

    await expect(
      guard.canActivate(new ExecutionContextHost([request])),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(request).not.toHaveProperty('authContext');
  });

  it('accepts a composer request with the authenticated owner as its precondition', async () => {
    const { guard } = makeGuard(
      vi.fn().mockResolvedValue({ userId: 'owner-a', sessionId: 'session-a' }),
    );

    const request = {
      socket: { remoteAddress: '127.0.0.1' },
      headers: {
        cookie: 'stead_session=token-a',
        'x-stead-expected-owner': 'owner-a',
      },
    };

    await expect(
      guard.canActivate(new ExecutionContextHost([request])),
    ).resolves.toBe(true);
    expect(request).toHaveProperty('authContext.userId', 'owner-a');
  });

  it('fails closed when the token is missing', async () => {
    const { guard } = makeGuard();

    await expect(
      guard.canActivate(new ExecutionContextHost([{ headers: {} }])),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('fails closed when the cookie token is malformed', async () => {
    const { guard } = makeGuard();

    await expect(
      guard.canActivate(
        new ExecutionContextHost([
          { headers: { cookie: 'stead_session=%E0%A4%A' } },
        ]),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('lets a @Public() route through without any token (#68)', async () => {
    const { guard, authService } = makeGuard(vi.fn(), true);

    await expect(
      guard.canActivate(new ExecutionContextHost([{ headers: {} }])),
    ).resolves.toBe(true);
    expect(authService.validateToken).not.toHaveBeenCalled();
  });

  it('fails closed when the token is unknown or revoked', async () => {
    const { guard } = makeGuard(vi.fn().mockResolvedValue(undefined));

    await expect(
      guard.canActivate(
        new ExecutionContextHost([
          {
            headers: { authorization: 'Bearer revoked-token' },
            socket: { remoteAddress: '127.0.0.1' },
          },
        ]),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

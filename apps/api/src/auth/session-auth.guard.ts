import {
  CanActivate,
  ConflictException,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as Sentry from '@sentry/nestjs';
import { AuthContext, type AuthenticatedRequest } from './auth-context';
import { AuthService } from './auth.service';
import { IS_PUBLIC_KEY } from './public.decorator';
import { getRequestToken } from './request-token';
import { getSessionMetadata } from './sessions/session-metadata';

export type SessionAuthService = Pick<AuthService, 'validateToken'>;

export type SessionAuthReflector = Pick<Reflector, 'getAllAndOverride'>;

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    @Inject(AuthService)
    private readonly authService: SessionAuthService,
    @Inject(Reflector)
    private readonly reflector: SessionAuthReflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Registered as a global APP_GUARD (#68): fail-closed by default, with
    // @Public() as the explicit, reviewable opt-out.
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = getRequestToken(request);

    if (!token) {
      throw new UnauthorizedException();
    }

    const session = await this.authService.validateToken(
      token,
      getSessionMetadata(request),
    );

    if (!session?.userId) {
      throw new UnauthorizedException();
    }

    // A cached browser view can outlive a session change in another tab.
    // This header is a precondition, never a source of authenticated identity.
    const expectedOwner = request.headers['x-stead-expected-owner'];

    if (expectedOwner !== undefined && expectedOwner !== session.userId) {
      throw new ConflictException(
        'The signed-in account changed. Reload Stead before sending.',
      );
    }

    request.authContext = new AuthContext(session.userId, session.sessionId);
    // Scoped to this request's isolation scope; the opaque id only.
    Sentry.setUser({ id: session.userId });

    return true;
  }
}

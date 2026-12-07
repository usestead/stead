import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { getSessionCredential } from './request-token';

export class AuthContext {
  constructor(
    readonly userId: string,
    readonly sessionId: string,
  ) {}
}

export type AuthenticatedRequest = Request & {
  authContext?: AuthContext;
};

export function getAuthContext(
  request: Pick<AuthenticatedRequest, 'authContext'>,
): AuthContext {
  // Fail closed on a partial context: @CurrentSession trusts sessionId, so require both.
  if (!request.authContext?.userId || !request.authContext.sessionId) {
    throw new UnauthorizedException();
  }

  return request.authContext;
}

export type SessionRequest = Pick<
  AuthenticatedRequest,
  'authContext' | 'headers'
>;

export function getSessionCaller(request: SessionRequest) {
  const { userId, sessionId } = getAuthContext(request);
  const credential = getSessionCredential(request);

  if (!credential) {
    throw new UnauthorizedException();
  }

  return { userId, sessionId, ...credential };
}

export type SessionCaller = ReturnType<typeof getSessionCaller>;

export const CurrentUser = createParamDecorator(
  // eslint-disable-next-line anti-slop/no-unknown-parameters -- mirrors NestJS's own `ParamDecoratorCallback` signature (`data: unknown` in `@nestjs/common`); this decorator ignores it, no domain type to accept.
  (_data: unknown, context: ExecutionContext): string => {
    return getAuthContext(
      context.switchToHttp().getRequest<AuthenticatedRequest>(),
    ).userId;
  },
);

export const CurrentSession = createParamDecorator(
  // eslint-disable-next-line anti-slop/no-unknown-parameters -- mirrors NestJS's own `ParamDecoratorCallback` signature (`data: unknown` in `@nestjs/common`); this decorator ignores it, no domain type to accept.
  (_data: unknown, context: ExecutionContext): string => {
    return getAuthContext(
      context.switchToHttp().getRequest<AuthenticatedRequest>(),
    ).sessionId;
  },
);

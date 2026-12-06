import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import {
  SESSION_IDLE_TTL_MS,
  SESSION_TOUCH_DEBOUNCE_MS,
  SESSION_TTL_MS,
} from './constants';
import type { ChangePasswordDto, LoginDto, RegisterDto } from './dto/auth.dto';
import {
  AuthTokenResponse,
  SessionResponse,
  SessionRevocationResponse,
  SessionsResponse,
} from './dto/auth.responses';
import { SessionTokenService } from './sessions/session-token.service';
import {
  type SessionRecord,
  type SessionRevocation,
  SessionsRepository,
} from './sessions/sessions.repository';
import { PasswordPolicyService } from './passwords/password-policy.service';
import { passwordRejection } from './passwords/password-rules';
import { PasswordService } from './passwords/password.service';
import { summarizeDevice } from './sessions/session-device';
import type { PasswordRuleFailure, User } from '../db/schema';
import { PublicUserResponse } from '../users/public-user.response';
import { toPublicUser, UsersService } from '../users/users.service';
import { pgErrorCode } from '../db/pg-error';

import type { SessionCaller } from './auth-context';
import type { SessionMetadata } from './sessions/session-metadata';

export type ValidatedSession = {
  userId: string;
  sessionId: string;
};

export type AuthUserDirectory = Pick<
  UsersService,
  'getUserByEmail' | 'getUserById' | 'createUser'
>;

export type AuthSessionStore = Pick<
  SessionsRepository,
  | 'findActiveAndTouch'
  | 'deleteStaleByTokenHash'
  | 'createForPassword'
  | 'rotatePassword'
  | 'revoke'
  | 'recordActivity'
  | 'listForUser'
  | 'findByIdForUser'
>;

export type AuthPasswordPolicy = Pick<PasswordPolicyService, 'check'>;

export type AuthPasswordHasher = Pick<PasswordService, 'hash' | 'compare'>;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(UsersService)
    private readonly usersService: AuthUserDirectory,
    @Inject(SessionsRepository)
    private readonly sessionsRepository: AuthSessionStore,
    private readonly sessionTokenService: SessionTokenService,
    @Inject(PasswordService)
    private readonly passwordService: AuthPasswordHasher,
    @Inject(PasswordPolicyService)
    private readonly passwordPolicy: AuthPasswordPolicy,
  ) {}

  async register(
    input: RegisterDto,
    metadata: SessionMetadata,
  ): Promise<AuthTokenResponse> {
    const email = normalizeEmail(input.email);

    const rejected = this.passwordPolicy.check(input.password, {
      email,
      name: input.name ?? null,
    });

    if (rejected) {
      throw passwordRejection(rejected);
    }

    const existing = await this.usersService.getUserByEmail(email);

    if (existing) {
      throw new ConflictException('User already exists');
    }

    const passwordHash = await this.passwordService.hash(input.password);
    let user: User;

    try {
      user = await this.usersService.createUser({
        email,
        name: input.name,
        password: passwordHash,
      });
    } catch (error) {
      // The existence check above is racy: two concurrent registrations for the same
      // email both pass it. The DB unique constraint on users.email is the real guard —
      // map its violation to 409 instead of leaking an unhandled 500.
      if (isUniqueViolation(error)) {
        throw new ConflictException('User already exists');
      }

      throw error;
    }

    return this.issueSession(user, metadata, passwordHash, null);
  }

  async login(
    input: LoginDto,
    metadata: SessionMetadata,
  ): Promise<AuthTokenResponse> {
    const email = normalizeEmail(input.email);
    const user = await this.usersService.getUserByEmail(email);

    if (!user?.password) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const passwordMatches = await this.passwordService.compare(
      input.password,
      user.password,
    );

    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const passwordCheck = this.passwordPolicy.check(input.password, {
      email: user.email ?? email,
      name: user.name,
    });

    return this.issueSession(user, metadata, user.password, passwordCheck);
  }

  async changePassword(
    caller: SessionCaller,
    input: ChangePasswordDto,
  ): Promise<{ token: string; session: SessionResponse }> {
    if (caller.transport !== 'cookie') {
      throw new UnauthorizedException('Cookie authentication is required');
    }

    const user = await this.usersService.getUserById(caller.userId);

    if (!user?.password) {
      throw new BadRequestException('Account has no local password');
    }

    await this.verifyPasswordChange(input, user, user.password);
    const passwordHash = await this.passwordService.hash(input.newPassword);
    const token = this.sessionTokenService.generateToken();

    const rotated = await this.sessionsRepository.rotatePassword(
      this.sessionIdentity(caller),
      {
        verifiedHash: user.password,
        passwordHash,
        tokenHash: this.sessionTokenService.hashToken(token),
      },
    );

    return { token, session: toSessionResponse(rotated, caller.sessionId) };
  }

  private async verifyPasswordChange(
    { currentPassword, newPassword }: ChangePasswordDto,
    user: User,
    passwordHash: string,
  ): Promise<void> {
    if (!(await this.passwordService.compare(currentPassword, passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }

    // After the current password, so a stolen cookie alone gets no rule feedback.
    const rejected = this.passwordPolicy.check(newPassword, {
      email: user.email ?? '',
      name: user.name,
    });

    if (rejected) {
      throw passwordRejection(rejected);
    }

    if (await this.passwordService.compare(newPassword, passwordHash)) {
      throw new BadRequestException(
        'New password must differ from the current password',
      );
    }
  }

  async validateToken(
    token: string,
    metadata?: SessionMetadata,
  ): Promise<ValidatedSession | undefined> {
    if (!token.trim()) {
      return undefined;
    }

    // Atomic validate-and-touch (#68): validity is checked in the same
    // statement that stamps last_seen_at (or a read-only fast path within the
    // debounce window) — no SELECT→check→UPDATE TOCTOU, no hot-path write.
    const tokenHash = this.sessionTokenService.hashToken(token);

    const session = await this.sessionsRepository.findActiveAndTouch(
      tokenHash,
      {
        idleTtlMs: SESSION_IDLE_TTL_MS,
        touchDebounceMs: SESSION_TOUCH_DEBOUNCE_MS,
      },
    );

    if (!session?.userId?.trim()) {
      // Housekeeping, not authorization: an expired/idle row serves no one —
      // and a housekeeping failure must never turn into an auth 500 (the
      // hourly cleanup cron covers whatever this best-effort delete misses).
      try {
        await this.sessionsRepository.deleteStaleByTokenHash(
          tokenHash,
          SESSION_IDLE_TTL_MS,
        );
      } catch {
        this.logger.warn(
          'Stale-session delete failed (cleanup cron will catch it)',
        );
      }

      return undefined;
    }

    if (metadata) {
      try {
        await this.sessionsRepository.recordActivity(session, metadata);
      } catch {
        // Sample writes do not authorize the request. SQL errors can contain metadata.
        this.logger.warn('Session activity sample failed');
      }
    }

    return { userId: session.userId, sessionId: session.id };
  }

  async getCurrentUser(userId: string): Promise<PublicUserResponse> {
    const user = await this.usersService.getUserById(userId);

    if (!user) {
      throw new UnauthorizedException();
    }

    return toPublicUser(user);
  }

  async listSessions(
    userId: string,
    currentSessionId: string,
  ): Promise<SessionsResponse> {
    const sessionRows = await this.sessionsRepository.listForUser(
      userId,
      SESSION_IDLE_TTL_MS,
    );

    return {
      sessions: sessionRows.map((session) =>
        toSessionResponse(session, currentSessionId),
      ),
    };
  }

  async getCurrentSession(
    userId: string,
    currentSessionId: string,
  ): Promise<SessionResponse> {
    const current = await this.sessionsRepository.findByIdForUser(
      userId,
      currentSessionId,
      SESSION_IDLE_TTL_MS,
    );

    if (!current) {
      throw new UnauthorizedException();
    }

    return toSessionResponse(current, currentSessionId);
  }

  async revokeSessions(
    caller: SessionCaller,
    target: SessionRevocation,
  ): Promise<SessionRevocationResponse> {
    return {
      revokedCount: await this.sessionsRepository.revoke(
        this.sessionIdentity(caller),
        target,
      ),
    };
  }

  private sessionIdentity({ userId, sessionId, token }: SessionCaller) {
    return {
      userId,
      sessionId,
      tokenHash: this.sessionTokenService.hashToken(token),
    };
  }

  private async issueSession(
    user: User,
    metadata: SessionMetadata,
    verifiedHash: string,
    passwordCheck: PasswordRuleFailure | null,
  ): Promise<AuthTokenResponse> {
    if (!user.id.trim()) {
      throw new UnauthorizedException('Tenant identity is required');
    }

    const token = this.sessionTokenService.generateToken();

    const input = {
      userId: user.id,
      tokenHash: this.sessionTokenService.hashToken(token),
      expires: new Date(Date.now() + SESSION_TTL_MS),
      passwordCheck,
      ...metadata,
    };

    const session = await this.sessionsRepository.createForPassword(
      input,
      verifiedHash,
    );

    return {
      token,
      user: toPublicUser(user),
      session: toSessionResponse(session, session.id),
    };
  }
}

export function toSessionResponse(
  session: SessionRecord,
  currentSessionId: string,
): SessionResponse {
  return {
    id: session.id,
    userAgent: session.userAgent,
    ip: session.ip,
    createdAt: session.createdAt,
    lastSeenAt: session.lastSeenAt,
    activityAt: session.activityAt,
    activityIp: session.activityIp,
    activityUserAgent: session.activityUserAgent,
    device: summarizeDevice(session.userAgent),
    activityDevice: summarizeDevice(session.activityUserAgent),
    passwordCheck: session.passwordCheck,
    expires: session.expires,
    current: session.id === currentSessionId,
  };
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Postgres unique-violation SQLSTATE. Drizzle wraps the postgres.js error, so
// read the code through `pgErrorCode`, which also looks at `cause`.
function isUniqueViolation(error: unknown): boolean {
  return pgErrorCode(error) === '23505';
}

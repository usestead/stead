import { DrizzleQueryError } from 'drizzle-orm';
import {
  AuthService,
  type AuthPasswordHasher,
  type AuthPasswordPolicy,
  type AuthSessionStore,
  type AuthUserDirectory,
  toSessionResponse,
} from './auth.service';
import {
  BadRequestException,
  ConflictException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { TEST_PASSWORD } from '../testing/test-password';
import type { SessionCaller } from './auth-context';
import type { SessionMetadata } from './sessions/session-metadata';
import { SessionTokenService } from './sessions/session-token.service';
import type { Session, User } from '../db/schema';

import type { Mocked } from 'vitest';

const user: User = {
  id: 'user-1',
  name: 'Alice',
  email: 'alice@example.com',
  emailVerified: null,
  image: null,
  password: '$2a$04$placeholder',
};

const session: Session = {
  id: 'session-1',
  userId: user.id,
  tokenHash: 'token-hash',
  expires: new Date('2026-09-01T00:00:00.000Z'),
  createdAt: new Date('2026-08-01T00:00:00.000Z'),
  lastSeenAt: new Date('2026-08-15T00:00:00.000Z'),
  userAgent: 'vitest-agent',
  ip: '127.0.0.1',
  activityAt: null,
  activityIp: null,
  activityUserAgent: null,
  passwordCheck: null,
};

function makeService(overrides?: {
  users?: Partial<Mocked<AuthUserDirectory>>;
  sessions?: Partial<Mocked<AuthSessionStore>>;
  passwordService?: Partial<Mocked<AuthPasswordHasher>>;
  passwordPolicy?: Partial<Mocked<AuthPasswordPolicy>>;
}) {
  const users: Mocked<AuthUserDirectory> = {
    getUserByEmail: vi.fn(),
    getUserById: vi.fn(),
    createUser: vi.fn(),
    ...overrides?.users,
  };

  const sessions: Mocked<AuthSessionStore> = {
    findActiveAndTouch: vi.fn(),
    deleteStaleByTokenHash: vi.fn(),
    createForPassword: vi.fn(),
    rotatePassword: vi.fn(),
    revoke: vi.fn(),
    recordActivity: vi.fn(),
    listForUser: vi.fn(),
    findByIdForUser: vi.fn(),
    ...overrides?.sessions,
  };

  const passwordService: Mocked<AuthPasswordHasher> = {
    hash: vi.fn(),
    compare: vi.fn(),
    ...overrides?.passwordService,
  };

  const passwordPolicy: Mocked<AuthPasswordPolicy> = {
    check: vi.fn().mockReturnValue(null),
    ...overrides?.passwordPolicy,
  };

  const tokenService = new SessionTokenService();

  const service = new AuthService(
    users,
    sessions,
    tokenService,
    passwordService,
    passwordPolicy,
  );

  return {
    service,
    users,
    sessions,
    tokenService,
    passwordService,
    passwordPolicy,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AuthService', () => {
  const metadata: SessionMetadata = {
    userAgent: 'vitest-agent',
    ip: '127.0.0.1',
  };

  it('login stores only a SHA-256 token hash, never the raw opaque token', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-08-01T00:00:00Z'));
    const password = 'correct horse battery staple';
    const passwordHash = 'stored-bcrypt-hash';
    const passwordUser = { ...user, password: passwordHash };

    const { service, users, sessions, tokenService, passwordService } =
      makeService({
        users: { getUserByEmail: vi.fn().mockResolvedValue(passwordUser) },
        passwordService: { compare: vi.fn().mockResolvedValue(true) },
      });

    sessions.createForPassword.mockImplementation((input) =>
      Promise.resolve({
        ...session,
        userId: input.userId,
        tokenHash: input.tokenHash,
        expires: input.expires,
        createdAt: new Date('2026-06-29T00:00:00.000Z'),
        lastSeenAt: new Date('2026-06-29T00:00:00.000Z'),
        userAgent: input.userAgent ?? null,
        ip: input.ip ?? null,
      }),
    );

    const result = await service.login(
      { email: 'alice@example.com', password },
      metadata,
    );

    expect(users.getUserByEmail).toHaveBeenCalledWith('alice@example.com');
    expect(passwordService.compare).toHaveBeenCalledWith(
      password,
      passwordHash,
    );
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sessions.createForPassword).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: user.id,
        expires: new Date('2026-08-31T00:00:00Z'),
        tokenHash: tokenService.hashToken(result.token),
        userAgent: metadata.userAgent,
        ip: metadata.ip,
      }),
      passwordHash,
    );
    expect(JSON.stringify(sessions.createForPassword.mock.calls)).not.toContain(
      result.token,
    );
  });

  it('registers a normalized email, hashes the password, and issues a session', async () => {
    const created: User = { ...user, password: 'hashed-password' };

    const { service, users, passwordService, sessions } = makeService({
      users: {
        getUserByEmail: vi.fn().mockResolvedValue(undefined),
        createUser: vi.fn().mockResolvedValue(created),
      },
      passwordService: { hash: vi.fn().mockResolvedValue('hashed-password') },
      sessions: { createForPassword: vi.fn().mockResolvedValue(session) },
    });

    const result = await service.register(
      { email: '  ALICE@EXAMPLE.COM ', name: 'Alice', password: TEST_PASSWORD },
      metadata,
    );

    expect(users.getUserByEmail).toHaveBeenCalledWith('alice@example.com');
    expect(passwordService.hash).toHaveBeenCalledWith(TEST_PASSWORD);
    expect(users.createUser).toHaveBeenCalledWith({
      email: 'alice@example.com',
      name: 'Alice',
      password: 'hashed-password',
    });
    expect(result.user).toMatchObject({ id: user.id, email: user.email });
    expect(sessions.createForPassword).toHaveBeenCalledWith(
      expect.objectContaining({ userId: user.id }),
      'hashed-password',
    );
  });

  it('rejects duplicate registrations before hashing', async () => {
    const { service, passwordService } = makeService({
      users: { getUserByEmail: vi.fn().mockResolvedValue(user) },
    });

    await expect(
      service.register(
        {
          email: ' ALICE@example.com ',
          name: 'Alice',
          password: TEST_PASSWORD,
        },
        metadata,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(passwordService.hash).not.toHaveBeenCalled();
  });

  it('maps a concurrent unique-email insert to a conflict and rethrows other failures', async () => {
    const uniqueFailure = Object.assign(new Error('duplicate'), {
      code: '23505',
    });

    const { service: uniqueService } = makeService({
      users: {
        getUserByEmail: vi.fn().mockResolvedValue(undefined),
        createUser: vi.fn().mockRejectedValue(uniqueFailure),
      },
      passwordService: { hash: vi.fn().mockResolvedValue('hash') },
    });

    await expect(
      uniqueService.register(
        { email: 'alice@example.com', name: 'Alice', password: TEST_PASSWORD },
        metadata,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const otherFailure = new Error('database offline');

    const { service: otherService } = makeService({
      users: {
        getUserByEmail: vi.fn().mockResolvedValue(undefined),
        createUser: vi.fn().mockRejectedValue(otherFailure),
      },
      passwordService: { hash: vi.fn().mockResolvedValue('hash') },
    });

    await expect(
      otherService.register(
        { email: 'alice@example.com', name: 'Alice', password: TEST_PASSWORD },
        metadata,
      ),
    ).rejects.toBe(otherFailure);
  });

  it('maps a unique-email violation that Drizzle wraps in a query error to a conflict', async () => {
    const wrapped = new DrizzleQueryError(
      'insert into "users"',
      [],
      Object.assign(new Error('duplicate key value'), { code: '23505' }),
    );

    const { service } = makeService({
      users: {
        getUserByEmail: vi.fn().mockResolvedValue(undefined),
        createUser: vi.fn().mockRejectedValue(wrapped),
      },
      passwordService: { hash: vi.fn().mockResolvedValue('hash') },
    });

    await expect(
      service.register(
        { email: 'alice@example.com', name: 'Alice', password: TEST_PASSWORD },
        metadata,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects missing passwords and password mismatches during login', async () => {
    const { service: missingPasswordService, passwordService } = makeService({
      users: {
        getUserByEmail: vi.fn().mockResolvedValue({ ...user, password: null }),
      },
    });

    await expect(
      missingPasswordService.login(
        { email: 'alice@example.com', password: TEST_PASSWORD },
        metadata,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(passwordService.compare).not.toHaveBeenCalled();

    const { service: mismatchService } = makeService({
      users: { getUserByEmail: vi.fn().mockResolvedValue(user) },
      passwordService: { compare: vi.fn().mockResolvedValue(false) },
    });

    await expect(
      mismatchService.login(
        { email: 'alice@example.com', password: 'wrong' },
        metadata,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('validateToken returns undefined for revoked or unknown sessions', async () => {
    const { service, sessions } = makeService({
      sessions: { findActiveAndTouch: vi.fn().mockResolvedValue(undefined) },
    });

    await expect(
      service.validateToken('revoked-token'),
    ).resolves.toBeUndefined();
    // Stale-row housekeeping runs on the miss path (best-effort delete).
    expect(sessions.deleteStaleByTokenHash).toHaveBeenCalled();
  });

  it('ignores blank tokens and keeps stale-session cleanup best-effort', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const { service, sessions } = makeService({
      sessions: {
        deleteStaleByTokenHash: vi.fn().mockRejectedValue(new Error('offline')),
      },
    });

    await expect(service.validateToken('   ')).resolves.toBeUndefined();
    expect(sessions.findActiveAndTouch).not.toHaveBeenCalled();

    sessions.findActiveAndTouch.mockResolvedValue({ ...session, userId: '  ' });
    await expect(service.validateToken('token')).resolves.toBeUndefined();
    expect(sessions.deleteStaleByTokenHash).toHaveBeenCalledOnce();
    expect(warn.mock.calls).toEqual([
      ['Stale-session delete failed (cleanup cron will catch it)'],
    ]);
  });

  it('keeps an authenticated session valid when recording activity fails', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const { service, sessions } = makeService({
      sessions: {
        findActiveAndTouch: vi.fn().mockResolvedValue(session),
        recordActivity: vi.fn().mockRejectedValue(new Error('offline')),
      },
    });

    const metadata = { userAgent: 'test browser' };

    await expect(service.validateToken('token', metadata)).resolves.toEqual({
      userId: session.userId,
      sessionId: session.id,
    });
    expect(sessions.recordActivity).toHaveBeenCalledWith(session, metadata);
    expect(warn.mock.calls).toEqual([['Session activity sample failed']]);
  });

  it('returns the verified public user and rejects an absent user', async () => {
    const { service } = makeService({
      users: { getUserById: vi.fn().mockResolvedValue(user) },
    });

    await expect(service.getCurrentUser(user.id)).resolves.toEqual({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      image: user.image,
    });

    const { service: missingService } = makeService({
      users: { getUserById: vi.fn().mockResolvedValue(undefined) },
    });

    await expect(missingService.getCurrentUser(user.id)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('lists sessions and marks only the current session', async () => {
    const second = { ...session, id: 'session-2' };

    const { service, sessions } = makeService({
      sessions: { listForUser: vi.fn().mockResolvedValue([session, second]) },
    });

    await expect(service.listSessions(user.id, session.id)).resolves.toEqual({
      sessions: [
        expect.objectContaining({ id: session.id, current: true }),
        expect.objectContaining({ id: second.id, current: false }),
      ],
    });
    expect(sessions.listForUser).toHaveBeenCalledWith(
      user.id,
      expect.any(Number),
    );
  });

  it('returns or rejects the current session using its owner and id', async () => {
    const { service, sessions } = makeService({
      sessions: { findByIdForUser: vi.fn().mockResolvedValue(session) },
    });

    await expect(
      service.getCurrentSession(user.id, session.id),
    ).resolves.toEqual(
      expect.objectContaining({ id: session.id, current: true }),
    );
    // The service owns no owner check of its own: the caller's id must reach
    // the repository, which is where the owner predicate lives.
    expect(sessions.findByIdForUser).toHaveBeenCalledWith(
      user.id,
      session.id,
      expect.any(Number),
    );

    sessions.findByIdForUser.mockResolvedValue(undefined);
    await expect(
      service.getCurrentSession(user.id, session.id),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('passes the verified owner, session and token hash to fenced revocation', async () => {
    const { service, sessions, tokenService } = makeService({
      sessions: { revoke: vi.fn().mockResolvedValue(1) },
    });

    const caller: SessionCaller = {
      userId: user.id,
      sessionId: session.id,
      token: 'token-to-revoke',
      transport: 'cookie',
    };

    const target = {
      kind: 'single',
      sessionId: 'session-2',
    } satisfies Parameters<AuthService['revokeSessions']>[1];

    await expect(service.revokeSessions(caller, target)).resolves.toEqual({
      revokedCount: 1,
    });
    expect(sessions.revoke).toHaveBeenCalledWith(
      {
        userId: user.id,
        sessionId: session.id,
        tokenHash: tokenService.hashToken(caller.token),
      },
      target,
    );
  });

  it('rejects issuing a session for an empty tenant identity', async () => {
    const { service } = makeService({
      users: {
        getUserByEmail: vi.fn().mockResolvedValue(undefined),
        createUser: vi.fn().mockResolvedValue({ ...user, id: ' ' }),
      },
      passwordService: { hash: vi.fn().mockResolvedValue('hash') },
    });

    await expect(
      service.register(
        { email: 'alice@example.com', name: 'Alice', password: TEST_PASSWORD },
        metadata,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('maps session response fields and current status', () => {
    const activityAt = new Date('2026-08-14T12:34:56.000Z');
    expect(
      toSessionResponse(
        {
          ...session,
          activityAt,
          activityIp: '192.0.2.1',
          activityUserAgent: 'new-agent',
        },
        session.id,
      ),
    ).toEqual({
      id: session.id,
      userAgent: session.userAgent,
      ip: session.ip,
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
      activityAt,
      activityIp: '192.0.2.1',
      activityUserAgent: 'new-agent',
      device: null,
      activityDevice: null,
      passwordCheck: null,
      expires: session.expires,
      current: true,
    });
    expect(toSessionResponse(session, 'other')).toMatchObject({
      current: false,
    });
  });
});

describe('AuthService.changePassword', () => {
  const caller: SessionCaller = {
    userId: user.id,
    sessionId: session.id,
    token: 'current-session-token',
    transport: 'cookie',
  };

  const input = {
    currentPassword: 'current password',
    newPassword: 'é'.repeat(36),
  };

  function makePasswordChangeService() {
    return makeService({
      users: { getUserById: vi.fn().mockResolvedValue(user) },
      passwordService: {
        compare: vi.fn((password) =>
          Promise.resolve(password === input.currentPassword),
        ),
        hash: vi.fn().mockResolvedValue('new-password-hash'),
      },
      sessions: { rotatePassword: vi.fn().mockResolvedValue(session) },
    });
  }

  it('accepts 72 UTF-8 bytes and rotates the current session to a fresh token', async () => {
    const { service, sessions, passwordService, tokenService } =
      makePasswordChangeService();

    const result = await service.changePassword(caller, input);

    expect(result.session).toMatchObject({ id: session.id, current: true });
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(passwordService.compare.mock.calls).toEqual([
      [input.currentPassword, user.password],
      [input.newPassword, user.password],
    ]);
    expect(passwordService.hash).toHaveBeenCalledExactlyOnceWith(
      input.newPassword,
    );
    expect(sessions.rotatePassword).toHaveBeenCalledExactlyOnceWith(
      {
        userId: user.id,
        sessionId: session.id,
        tokenHash: tokenService.hashToken(caller.token),
      },
      {
        verifiedHash: user.password,
        passwordHash: 'new-password-hash',
        tokenHash: tokenService.hashToken(result.token),
      },
    );
  });

  it('rejects bearer authentication before loading the account', async () => {
    const { service, users, sessions } = makePasswordChangeService();

    await expect(
      service.changePassword({ ...caller, transport: 'bearer' }, input),
    ).rejects.toThrow(
      new UnauthorizedException('Cookie authentication is required'),
    );
    expect(users.getUserById).not.toHaveBeenCalled();
    expect(sessions.rotatePassword).not.toHaveBeenCalled();
  });

  it('rejects accounts without a local password', async () => {
    const { service, users, passwordService, sessions } =
      makePasswordChangeService();

    users.getUserById.mockResolvedValue({ ...user, password: null });

    await expect(service.changePassword(caller, input)).rejects.toThrow(
      new BadRequestException('Account has no local password'),
    );
    expect(passwordService.compare).not.toHaveBeenCalled();
    expect(sessions.rotatePassword).not.toHaveBeenCalled();
  });

  it.each([
    {
      passwordChange: { ...input, currentPassword: 'incorrect password' },
      message: 'Current password is incorrect',
    },
    {
      passwordChange: { ...input, newPassword: input.currentPassword },
      message: 'New password must differ from the current password',
    },
  ])(
    'rejects invalid changes with "$message"',
    async ({ passwordChange, message }) => {
      const { service, passwordService, sessions } =
        makePasswordChangeService();

      await expect(
        service.changePassword(caller, passwordChange),
      ).rejects.toThrow(new BadRequestException(message));
      expect(passwordService.hash).not.toHaveBeenCalled();
      expect(sessions.rotatePassword).not.toHaveBeenCalled();
    },
  );
});

describe('AuthService password policy', () => {
  const metadata: SessionMetadata = { userAgent: 'vitest-agent' };
  const passwordUser = { ...user, password: 'stored-bcrypt-hash' };

  it('rejects at registration before the email lookup, with the coded envelope', async () => {
    const { service, users, passwordService, passwordPolicy } = makeService({
      passwordPolicy: { check: vi.fn().mockReturnValue('too_short') },
    });

    await expect(
      service.register(
        { email: ' ALICE@example.com ', name: 'Alice', password: 'short' },
        metadata,
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        statusCode: 400,
        message: 'Use at least 15 characters.',
        code: 'password_too_short',
      },
    });
    expect(passwordPolicy.check).toHaveBeenCalledWith('short', {
      email: 'alice@example.com',
      name: 'Alice',
    });
    expect(users.getUserByEmail).not.toHaveBeenCalled();
    expect(passwordService.hash).not.toHaveBeenCalled();
    expect(users.createUser).not.toHaveBeenCalled();
  });

  it('uses a null name when registration has none', async () => {
    const { service, passwordPolicy } = makeService({
      users: { getUserByEmail: vi.fn().mockResolvedValue(passwordUser) },
    });

    await expect(
      service.register({ email: 'a@example.com', password: 'x' }, metadata),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(passwordPolicy.check).toHaveBeenCalledWith('x', {
      email: 'a@example.com',
      name: null,
    });
  });

  it('stamps the sign-in session with the failed rule and the stored account', async () => {
    const { service, sessions, passwordPolicy } = makeService({
      users: { getUserByEmail: vi.fn().mockResolvedValue(passwordUser) },
      passwordService: { compare: vi.fn().mockResolvedValue(true) },
      passwordPolicy: { check: vi.fn().mockReturnValue('breached') },
      sessions: {
        createForPassword: vi.fn().mockResolvedValue({
          ...session,
          passwordCheck: 'breached',
        }),
      },
    });

    const result = await service.login(
      { email: 'alice@example.com', password: 'entered' },
      metadata,
    );

    expect(passwordPolicy.check).toHaveBeenCalledWith('entered', {
      email: 'alice@example.com',
      name: 'Alice',
    });
    expect(sessions.createForPassword).toHaveBeenCalledWith(
      expect.objectContaining({ passwordCheck: 'breached' }),
      'stored-bcrypt-hash',
    );
    expect(result.session.passwordCheck).toBe('breached');
  });

  it('does not check the rules after an incorrect password', async () => {
    const { service, passwordPolicy } = makeService({
      users: { getUserByEmail: vi.fn().mockResolvedValue(passwordUser) },
      passwordService: { compare: vi.fn().mockResolvedValue(false) },
    });

    await expect(
      service.login(
        { email: 'alice@example.com', password: 'wrong' },
        metadata,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(passwordPolicy.check).not.toHaveBeenCalled();
  });

  it('rejects a password change on the stored account words after the current password verifies', async () => {
    const { service, passwordService, passwordPolicy, sessions } = makeService({
      users: { getUserById: vi.fn().mockResolvedValue(passwordUser) },
      passwordService: { compare: vi.fn().mockResolvedValue(true) },
      passwordPolicy: { check: vi.fn().mockReturnValue('context_word') },
    });

    await expect(
      service.changePassword(
        {
          userId: user.id,
          sessionId: session.id,
          token: 'current-session-token',
          transport: 'cookie',
        },
        { currentPassword: 'current', newPassword: 'lovelace-anything' },
      ),
    ).rejects.toMatchObject({
      response: { code: 'password_context_word' },
    });
    expect(passwordPolicy.check).toHaveBeenCalledWith('lovelace-anything', {
      email: 'alice@example.com',
      name: 'Alice',
    });
    expect(passwordService.compare).toHaveBeenCalledTimes(1);
    expect(sessions.rotatePassword).not.toHaveBeenCalled();
  });

  it('gives no rule feedback when the current password is wrong', async () => {
    const { service, passwordPolicy } = makeService({
      users: { getUserById: vi.fn().mockResolvedValue(passwordUser) },
      passwordService: { compare: vi.fn().mockResolvedValue(false) },
      passwordPolicy: { check: vi.fn().mockReturnValue('breached') },
    });

    const attempt = service.changePassword(
      {
        userId: user.id,
        sessionId: session.id,
        token: 'current-session-token',
        transport: 'cookie',
      },
      { currentPassword: 'wrong', newPassword: 'any-new-password-here' },
    );

    await expect(attempt).rejects.toEqual(
      new BadRequestException('Current password is incorrect'),
    );
    expect(passwordPolicy.check).not.toHaveBeenCalled();
  });
});

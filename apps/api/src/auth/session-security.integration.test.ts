import { randomUUID } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import request from 'supertest';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { sessions, users } from '../db/schema';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { cookieOf } from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { PasswordService } from './passwords/password.service';
import { SessionTokenService } from './sessions/session-token.service';
import { SessionsRepository } from './sessions/sessions.repository';

const currentPassword = TEST_PASSWORD;
const newPassword = `${TEST_PASSWORD}-replacement`;
const changePath = '/auth/v1/password';

describe('account session security over HTTP and Postgres', () => {
  let app: INestApplication;
  let http: string;
  let db: PostgresJsDatabase;
  let clientNumber = 0;

  beforeAll(async () => {
    const testingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .compile();

    app = testingModule.createNestApplication();
    configureApp(app, '1');
    await app.listen(0, '127.0.0.1');
    http = await app.getUrl();
    db = app.get<PostgresJsDatabase>('DB_DEV');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
  });

  async function register(password = currentPassword) {
    const email = `${randomUUID().replaceAll('-', '')}@example.com`;
    const ip = `192.0.2.${++clientNumber}`;

    const response = await request(http)
      .post('/auth/v1/register')
      .set('X-Forwarded-For', ip)
      .set('User-Agent', 'creation-agent')
      .send({ email, password })
      .expect(201);

    return { email, ip, cookie: cookieOf(response) };
  }

  type Account = Awaited<ReturnType<typeof register>>;

  function signIn(account: Account, password = currentPassword) {
    return request(http)
      .post('/auth/v1/login')
      .set('X-Forwarded-For', account.ip)
      .send({ email: account.email, password });
  }

  function change(account: Account, body = { currentPassword, newPassword }) {
    return request(http)
      .post(changePath)
      .set('X-Forwarded-For', account.ip)
      .set('Cookie', account.cookie)
      .send(body);
  }

  function me(cookie: string) {
    return request(http).get('/auth/v1/me').set('Cookie', cookie);
  }

  function token(cookie: string): string {
    return cookie.slice('stead_session='.length);
  }

  async function readSession(cookie: string) {
    const hash = app
      .get<SessionTokenService>(SessionTokenService)
      .hashToken(token(cookie));

    const [session] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, hash));

    expect(session).toBeDefined();

    return session;
  }

  it('records a bounded HTTP sample separately from creation and idle activity', async () => {
    const account = await register();
    const created = await readSession(account.cookie);
    await me(account.cookie)
      .set('X-Forwarded-For', '198.51.100.10')
      .set('User-Agent', 'a'.repeat(700))
      .expect(200);

    const first = await readSession(account.cookie);
    expect(first.activityAt).toBeInstanceOf(Date);
    expect(first).toMatchObject({
      createdAt: created.createdAt,
      ip: account.ip,
      userAgent: 'creation-agent',
      activityIp: '198.51.100.10',
      activityUserAgent: 'a'.repeat(512),
      lastSeenAt: created.lastSeenAt,
    });

    await me(account.cookie)
      .set('X-Forwarded-For', '198.51.100.11')
      .set('User-Agent', 'debounced-agent')
      .expect(200);
    expect(await readSession(account.cookie)).toEqual(first);

    await db
      .update(sessions)
      .set({
        activityAt: new Date(Date.now() - 61_000),
        lastSeenAt: new Date(Date.now() - 61_000),
      })
      .where(eq(sessions.id, first.id));
    const beforeHeartbeat = await readSession(account.cookie);
    // WebSocket upgrade and rechecks both call the transport-neutral validator.
    await expect(
      app.get<AuthService>(AuthService).validateToken(token(account.cookie)),
    ).resolves.toEqual({ userId: first.userId, sessionId: first.id });
    const afterHeartbeat = await readSession(account.cookie);
    expect(afterHeartbeat.lastSeenAt.getTime()).toBeGreaterThan(
      beforeHeartbeat.lastSeenAt.getTime(),
    );
    expect(afterHeartbeat.activityAt).toEqual(beforeHeartbeat.activityAt);

    await me(account.cookie)
      .set('X-Forwarded-For', '198.51.100.12')
      .expect(200);
    expect(await readSession(account.cookie)).toMatchObject({
      activityIp: '198.51.100.12',
      activityUserAgent: null,
      lastSeenAt: afterHeartbeat.lastSeenAt,
      userAgent: 'creation-agent',
      ip: account.ip,
    });
  });

  it('keeps the winning sample when two requests see the same stale row', async () => {
    const account = await register();
    const repository = app.get<SessionsRepository>(SessionsRepository);
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();

    const record = vi
      .spyOn(repository, 'recordActivity')
      .mockImplementationOnce(async (...args) => {
        record.mockRestore();
        entered.resolve();
        await resume.promise;

        return repository.recordActivity(...args);
      });

    const first = me(account.cookie)
      .set('X-Forwarded-For', '198.51.100.40')
      .set('User-Agent', 'first-agent')
      .then((response) => response);

    const early = await Promise.race([entered.promise, first]);
    expect(early && early.status).toBeUndefined();

    try {
      await me(account.cookie)
        .set('X-Forwarded-For', '198.51.100.41')
        .set('User-Agent', 'second-agent')
        .expect(200);
    } finally {
      resume.resolve();
    }

    expect((await first).status).toBe(200);
    expect(await readSession(account.cookie)).toMatchObject({
      activityIp: '198.51.100.41',
      activityUserAgent: 'second-agent',
    });
  });

  it.each([{ expires: new Date(0) }, { lastSeenAt: new Date(0) }])(
    'excludes an expired or idle session from the list and denies authentication',
    async (expiry) => {
      const account = await register();
      const otherCookie = cookieOf(await signIn(account).expect(200));
      const expired = await readSession(otherCookie);
      await db.update(sessions).set(expiry).where(eq(sessions.id, expired.id));

      await request(http)
        .get('/auth/v1/sessions')
        .set('Cookie', account.cookie)
        .expect(200)
        .expect(({ body }) => {
          expect(body).toEqual({
            sessions: [expect.objectContaining({ current: true })],
          });
        });
      await me(otherCookie).expect(401);
    },
  );

  it('lists only owned metadata and treats foreign and absent session IDs alike', async () => {
    const account = await register();
    const other = await register();
    const secondCookie = cookieOf(await signIn(account).expect(200));
    const current = await readSession(account.cookie);
    const second = await readSession(secondCookie);
    const foreign = await readSession(other.cookie);

    await request(http)
      .get('/auth/v1/sessions')
      .set('Cookie', account.cookie)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual({
          sessions: [
            expect.objectContaining({
              id: second.id,
              current: false,
              activityAt: null,
              activityIp: null,
              activityUserAgent: null,
            }),
            expect.objectContaining({ id: current.id, current: true }),
          ],
        });
        expect(JSON.stringify(body)).not.toMatch(/token|tokenHash|userId/);
      });

    for (const id of [foreign.id, randomUUID(), current.id]) {
      await request(http)
        .delete(`/auth/v1/sessions/${id}`)
        .set('Cookie', account.cookie)
        .expect(200, { revokedCount: 0 });
    }

    await request(http)
      .delete(`/auth/v1/sessions/${second.id}`)
      .set('Cookie', account.cookie)
      .expect(200, { revokedCount: 1 });
    await me(secondCookie).expect(401);

    const third = cookieOf(await signIn(account).expect(200));
    await request(http)
      .delete('/auth/v1/sessions')
      .set('Cookie', account.cookie)
      .expect(200, { revokedCount: 1 });
    await me(third).expect(401);
    await me(account.cookie).expect(200);
    await me(other.cookie).expect(200);
  });

  it('rotates one cookie, revokes siblings, and accepts only the new password for sign-in', async () => {
    const account = await register();
    const before = await readSession(account.cookie);
    const sibling = cookieOf(await signIn(account).expect(200));

    const boundaryPassword = 'é'.repeat(36);

    const response = await change(account, {
      currentPassword,
      newPassword: boundaryPassword,
    }).expect(200);

    const replacement = cookieOf(response);
    expect(replacement).not.toBe(account.cookie);
    expect(response.get('Set-Cookie')?.[0]).toMatch(/HttpOnly/i);
    expect(response.body).toMatchObject({ id: before.id, current: true });
    expect(response.text).not.toContain(token(replacement));
    expect(response.text).not.toContain(boundaryPassword);

    expect(await readSession(replacement)).toMatchObject({
      id: before.id,
      createdAt: before.createdAt,
      ip: before.ip,
      userAgent: before.userAgent,
      expires: before.expires,
    });
    await me(replacement).expect(200);
    await me(account.cookie).expect(401);
    await me(sibling).expect(401);
    await signIn(account).expect(401);
    await signIn(account, boundaryPassword).expect(200);
  });

  it('rejects bearer authentication, incorrect passwords, equivalents, and passwords over 72 bytes', async () => {
    const account = await register('é'.repeat(36));
    const before = await readSession(account.cookie);
    const sibling = cookieOf(await signIn(account, 'é'.repeat(36)).expect(200));
    await request(http)
      .post(changePath)
      .set('Authorization', `Bearer ${token(account.cookie)}`)
      .send({ currentPassword: 'é'.repeat(36), newPassword })
      .expect(401);

    const legacy = 'é'.repeat(36);

    const rejected = [
      {
        password: 'incorrect-password',
        replacement: newPassword,
        message: 'Current password is incorrect',
      },
      {
        password: legacy + 'legacy suffix',
        replacement: legacy,
        message: 'New password must differ from the current password',
      },
      {
        password: legacy,
        replacement: 'é'.repeat(37),
        message: 'Use at most 72 bytes.',
      },
      {
        password: legacy,
        replacement: 'short',
        message: 'Use at least 15 characters.',
      },
    ];

    for (const { password, replacement, message } of rejected) {
      const response = await change(account, {
        currentPassword: password,
        newPassword: replacement,
      }).expect(400);

      expect(response.get('Set-Cookie')).toBeUndefined();
      expect(response.text).toContain(message);
      expect(response.text).not.toContain(password);
    }

    const after = await readSession(account.cookie);
    expect(after.tokenHash).toBe(before.tokenHash);
    await me(sibling).expect(200);
    await signIn(account, 'é'.repeat(36)).expect(200);
  });

  it('does not set a password on an account without a local password', async () => {
    const account = await register();
    await db
      .update(users)
      .set({ password: null })
      .where(eq(users.email, account.email));
    await change(account).expect(400);

    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, account.email));

    expect(user.password).toBeNull();
    await me(account.cookie).expect(200);
  });

  it('limits password verification per client IP', async () => {
    const account = await register();

    const compare = vi.spyOn(
      app.get<PasswordService>(PasswordService),
      'compare',
    );

    const invalid = { currentPassword: 'incorrect-password', newPassword };

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await change(account, invalid).expect(400);
    }

    await change(account, invalid).expect(429);
    expect(compare).toHaveBeenCalledTimes(10);
    await me(account.cookie).expect(200);
  });

  it('rejects a sign-in verified before rotation when it reaches issuance afterward', async () => {
    const account = await register();
    const passwords = app.get<PasswordService>(PasswordService);
    const original = new PasswordService();
    const verified = Promise.withResolvers<void>();
    const issue = Promise.withResolvers<void>();
    vi.spyOn(passwords, 'compare').mockImplementationOnce(async (...args) => {
      const result = await original.compare(...args);
      verified.resolve();
      await issue.promise;

      return result;
    });

    const pending = signIn(account).then((response) => response);

    const rotation = await Promise.race([verified.promise, pending]).then(
      async (early) => {
        expect(early && early.status).toBeUndefined();

        try {
          return await change(account);
        } finally {
          issue.resolve();
        }
      },
    );

    expect(rotation.status).toBe(200);
    const stale = await pending;
    expect(stale.status).toBe(401);
    expect(stale.get('Set-Cookie')).toBeUndefined();
    await me(cookieOf(rotation)).expect(200);
  });

  it('rejects registration session issuance if the newly created password already changed', async () => {
    const email = `${randomUUID().replaceAll('-', '')}@example.com`;
    const ip = `192.0.2.${++clientNumber}`;
    const directory = app.get<UsersService>(UsersService);
    const created = Promise.withResolvers<void>();
    const issue = Promise.withResolvers<void>();

    const create = vi
      .spyOn(directory, 'createUser')
      .mockImplementationOnce(async (input) => {
        create.mockRestore();
        const user = await directory.createUser(input);
        created.resolve();
        await issue.promise;

        return user;
      });

    const registration = request(http)
      .post('/auth/v1/register')
      .set('X-Forwarded-For', ip)
      .send({ email, password: currentPassword })
      .then((response) => response);

    const early = await Promise.race([created.promise, registration]);
    expect(early && early.status).toBeUndefined();

    try {
      const signInResponse = await signIn({ email, ip, cookie: '' }).expect(
        200,
      );

      const changed = await change({
        email,
        ip,
        cookie: cookieOf(signInResponse),
      }).expect(200);

      await me(cookieOf(changed)).expect(200);
    } finally {
      issue.resolve();
    }

    const stale = await registration;
    expect(stale.status).toBe(401);
    expect(stale.get('Set-Cookie')).toBeUndefined();
  });

  it('revokes an old-password sign-in that commits while rotation is preparing', async () => {
    const account = await register();
    const passwords = app.get<PasswordService>(PasswordService);
    const original = new PasswordService();
    const preparing = Promise.withResolvers<void>();
    const rotate = Promise.withResolvers<void>();
    vi.spyOn(passwords, 'hash').mockImplementationOnce(async (input) => {
      preparing.resolve();
      await rotate.promise;

      return original.hash(input);
    });

    const pending = change(account).then((response) => response);
    const early = await Promise.race([preparing.promise, pending]);
    expect(early && early.status).toBeUndefined();

    const issued = await Promise.resolve(signIn(account)).finally(() =>
      rotate.resolve(),
    );

    expect(issued.status).toBe(200);
    const changed = await pending;
    expect(changed.status).toBe(200);
    await me(cookieOf(issued)).expect(401);
    await me(cookieOf(changed)).expect(200);
  });

  it('rejects rotation if its caller was revoked after password verification', async () => {
    const account = await register();
    const sibling = cookieOf(await signIn(account).expect(200));
    const caller = await readSession(account.cookie);
    const passwords = app.get<PasswordService>(PasswordService);
    const original = new PasswordService();
    vi.spyOn(passwords, 'hash').mockImplementationOnce(async (input) => {
      await request(http)
        .delete(`/auth/v1/sessions/${caller.id}`)
        .set('Cookie', sibling)
        .expect(200, { revokedCount: 1 });

      return original.hash(input);
    });

    await change(account).expect(401);
    await me(sibling).expect(200);
    await signIn(account).expect(200);
  });

  it.each(['/current', '?scope=others', '?scope=all', '/single'])(
    'rejects a revocation admitted before rotation with target %s',
    async (path) => {
      const account = await register();
      const auth = app.get<AuthService>(AuthService);
      let replacementCookie = '';
      let newSessionId = '';

      const revoke = vi
        .spyOn(auth, 'revokeSessions')
        .mockImplementationOnce(async (...args) => {
          revoke.mockRestore();
          replacementCookie = cookieOf(await change(account).expect(200));

          const newSession = cookieOf(
            await signIn(account, newPassword).expect(200),
          );

          newSessionId = (await readSession(newSession)).id;

          return auth.revokeSessions(...args);
        });

      const target = await readSession(account.cookie);

      const response = await request(http)
        .delete(
          `/auth/v1/sessions${path === '/single' ? `/${target.id}` : path}`,
        )
        .set('Cookie', account.cookie)
        .expect(401);

      expect(response.get('Set-Cookie')).toBeUndefined();
      await me(replacementCookie).expect(200);

      const remaining = await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(eq(sessions.userId, target.userId));

      expect(remaining.map(({ id }) => id)).toEqual(
        expect.arrayContaining([target.id, newSessionId]),
      );
    },
  );

  it('allows only one rotation when two requests verify the same password', async () => {
    const account = await register();
    const passwords = app.get<PasswordService>(PasswordService);
    const original = new PasswordService();
    const preparing = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    vi.spyOn(passwords, 'hash').mockImplementationOnce(async (input) => {
      preparing.resolve();
      await resume.promise;

      return original.hash(input);
    });

    const pending = change(account).then((response) => response);
    const early = await Promise.race([preparing.promise, pending]);
    expect(early && early.status).toBeUndefined();
    const winnerPassword = `${TEST_PASSWORD}-winner`;

    const winner = await Promise.resolve(
      change(account, {
        currentPassword,
        newPassword: winnerPassword,
      }),
    ).finally(() => resume.resolve());

    expect(winner.status).toBe(200);
    const stale = await pending;
    expect(stale.status).toBe(401);
    expect(stale.get('Set-Cookie')).toBeUndefined();
    await me(cookieOf(winner)).expect(200);
    await signIn(account, newPassword).expect(401);
    await signIn(account, winnerPassword).expect(200);
  });

  it('rolls back the password and keeps both sessions when token rotation fails', async () => {
    const account = await register();
    const sibling = cookieOf(await signIn(account).expect(200));
    const caller = await readSession(account.cookie);
    vi.spyOn(
      app.get<SessionTokenService>(SessionTokenService),
      'generateToken',
    ).mockReturnValueOnce(token(sibling));

    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const response = await change(account).expect(500);
    const diagnostics: Array<unknown> = log.mock.calls.flat();
    expect(diagnostics.find((entry) => entry instanceof Error)).toMatchObject({
      message: 'Account session transaction failed',
      cause: '23505',
    });
    expect(response.get('Set-Cookie')).toBeUndefined();
    expect(response.text).not.toContain(token(sibling));
    await me(account.cookie).expect(200);
    await me(sibling).expect(200);
    await signIn(account).expect(200);
    await signIn(account, newPassword).expect(401);
    expect((await readSession(account.cookie)).tokenHash).toBe(
      caller.tokenHash,
    );
  });
});

import { randomUUID } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { count, eq, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import request from 'supertest';
import { z } from 'zod';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { pgErrorCode } from '../db/pg-error';
import { sessions, users } from '../db/schema';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { cookieOf } from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';
import { PasswordService } from './passwords/password.service';
import { SessionTokenService } from './sessions/session-token.service';

vi.setConfig({ testTimeout: 30_000 });

// In the Pwned Passwords top 1M and the bundled list; at least 15 code points.
const BREACHED = '1qaz2wsx3edc4rfv';
const REPLACEMENT = `${TEST_PASSWORD}-replacement`;

// A password built from this word is not in the bundled list. A random word
// would be reported as breached about once in 1,000 runs, because the list is
// a Bloom filter that is checked before the account words.
const EMAIL_WORD = 'policyholder';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';

const deviceBody = z
  .object({
    browser: z.string().nullable(),
    browserVersion: z.string().nullable(),
    os: z.string().nullable(),
    osVersion: z.string().nullable(),
    deviceType: z.string().nullable(),
  })
  .nullable();

const sessionBody = z.object({
  id: z.string(),
  userAgent: z.string().nullable(),
  passwordCheck: z.string().nullable(),
  device: deviceBody,
  activityDevice: deviceBody,
});

const authBody = z.object({ session: sessionBody });
const sessionsBody = z.object({ sessions: z.array(sessionBody) });

type RegisterBody = { email: string; password: string; name?: string };

type ChangeBody = { currentPassword: string; newPassword: string };

describe('password policy and sign-in warning over HTTP and Postgres', () => {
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

  afterAll(async () => {
    await app?.close();
  });

  function freshIp() {
    clientNumber += 1;

    return `198.51.100.${clientNumber}`;
  }

  function freshEmail(prefix = 'policy') {
    return `${prefix}${randomUUID().replaceAll('-', '')}@example.com`;
  }

  function register(body: RegisterBody, ip = freshIp()) {
    return request(http)
      .post('/auth/v1/register')
      .set('X-Forwarded-For', ip)
      .send(body);
  }

  function signIn(email: string, password: string, ip = freshIp()) {
    return request(http)
      .post('/auth/v1/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password });
  }

  function change(cookie: string, body: ChangeBody) {
    return request(http)
      .post('/auth/v1/password')
      .set('X-Forwarded-For', freshIp())
      .set('Cookie', cookie)
      .send(body);
  }

  function currentSession(cookie: string) {
    return request(http).get('/auth/v1/sessions/current').set('Cookie', cookie);
  }

  async function userRows(email: string) {
    return db.select().from(users).where(eq(users.email, email));
  }

  async function seedBreachedAccount(name: string | null = null) {
    const email = freshEmail('seed');
    const hash = await app.get<PasswordService>(PasswordService).hash(BREACHED);

    const [user] = await db
      .insert(users)
      .values({ email, name, password: hash })
      .returning();

    return { email, id: user.id, hash };
  }

  describe('registration', () => {
    function expectRejection(
      response: request.Response,
      code: string,
      message: string,
    ) {
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ statusCode: 400, message, code });
      expect(response.get('Set-Cookie')).toBeUndefined();
    }

    it('rejects 14 code points and accepts 15 without character classes', async () => {
      const email = freshEmail();

      const short = await register({ email, password: 'a'.repeat(14) });
      expectRejection(
        short,
        'password_too_short',
        'Use at least 15 characters.',
      );
      expect(await userRows(email)).toHaveLength(0);

      const accepted = await register({ email, password: 'quiet lemon trees' });
      expect(accepted.status).toBe(201);
    });

    it('measures 72 bytes at the edge with multibyte input', async () => {
      const edge = await register({
        email: freshEmail(),
        password: 'é'.repeat(36),
      });

      expect(edge.status).toBe(201);
      const email = freshEmail();

      const over = await register({ email, password: 'é'.repeat(40) });
      expectRejection(over, 'password_too_long', 'Use at most 72 bytes.');
      expect(await userRows(email)).toHaveLength(0);
    });

    it('rejects a breached password and creates no user', async () => {
      const email = freshEmail();
      const response = await register({ email, password: BREACHED });

      expectRejection(
        response,
        'password_breached',
        'This password is common or appears in known data breaches. Choose another.',
      );
      expect(await userRows(email)).toHaveLength(0);
    });

    it('rejects the email local part, the name, and the service name', async () => {
      const message =
        "Don't use your name, email, or the service name in your password.";

      for (const [body, password] of [
        [
          { email: `${EMAIL_WORD}@example.com` },
          `${EMAIL_WORD.toUpperCase()}-${TEST_PASSWORD}`,
        ],
        [
          { email: freshEmail(), name: 'Ada Lovelace' },
          `${TEST_PASSWORD}-lovelace`,
        ],
        [{ email: freshEmail() }, `${TEST_PASSWORD}-STEAD-2026`],
      ] as const) {
        const response = await register({ ...body, password });
        expectRejection(response, 'password_context_word', message);
        expect(await userRows(body.email)).toHaveLength(0);
      }
    });

    it('ignores account parts under 4 characters and accepts a missing name', async () => {
      const email = `al.${randomUUID().replaceAll('-', '')}@example.com`;

      const response = await register({
        email,
        password: `al-${TEST_PASSWORD}`,
      });

      expect(response.status).toBe(201);

      const noName = await register({
        email: freshEmail(),
        password: TEST_PASSWORD,
      });

      expect(noName.status).toBe(201);
    });

    it('checks the rules before the email existence lookup', async () => {
      const email = freshEmail();
      await register({ email, password: TEST_PASSWORD }).expect(201);

      const weak = await register({ email, password: 'a'.repeat(14) });
      expectRejection(
        weak,
        'password_too_short',
        'Use at least 15 characters.',
      );

      const duplicate = await register({ email, password: REPLACEMENT });
      expect(duplicate.status).toBe(409);
    });

    it('reports a short breached password as too short', async () => {
      const response = await register({
        email: freshEmail(),
        password: 'password',
      });

      expectRejection(
        response,
        'password_too_short',
        'Use at least 15 characters.',
      );
    });
  });

  describe('password change', () => {
    async function account(name?: string, email = freshEmail()) {
      const registered = await register({
        email,
        password: TEST_PASSWORD,
        name,
      }).expect(201);

      return { email, cookie: cookieOf(registered) };
    }

    it.each([
      ['a short password', 'a'.repeat(14), 'password_too_short'],
      ['a breached password', BREACHED, 'password_breached'],
      ['72 bytes exceeded', 'é'.repeat(37), 'password_too_long'],
      ['the stored name', `${TEST_PASSWORD}-Lovelace`, 'password_context_word'],
    ])(
      'rejects %s without a password or session change',
      async (_label, newPassword, code) => {
        const { email, cookie } = await account('Ada Lovelace');

        const sibling = cookieOf(
          await signIn(email, TEST_PASSWORD).expect(200),
        );

        const [before] = await userRows(email);

        const response = await change(cookie, {
          currentPassword: TEST_PASSWORD,
          newPassword,
        });

        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ statusCode: 400, code });
        expect(response.get('Set-Cookie')).toBeUndefined();
        expect((await userRows(email))[0].password).toBe(before.password);
        await request(http)
          .get('/auth/v1/me')
          .set('Cookie', cookie)
          .expect(200);
        await request(http)
          .get('/auth/v1/me')
          .set('Cookie', sibling)
          .expect(200);
      },
    );

    it('rejects the stored email local part', async () => {
      const { cookie } = await account(undefined, freshEmail(`${EMAIL_WORD}.`));

      const response = await change(cookie, {
        currentPassword: TEST_PASSWORD,
        newPassword: `${EMAIL_WORD}-${TEST_PASSWORD}`,
      });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'password_context_word' });
    });

    it('accepts a compliant replacement', async () => {
      const { cookie } = await account();

      await change(cookie, {
        currentPassword: TEST_PASSWORD,
        newPassword: REPLACEMENT,
      }).expect(200);
    });
  });

  describe('sign-in warning', () => {
    it('marks a breached sign-in session and keeps a compliant one clean', async () => {
      const seeded = await seedBreachedAccount();
      const breached = await signIn(seeded.email, BREACHED).expect(200);
      expect(authBody.parse(breached.body).session.passwordCheck).toBe(
        'breached',
      );

      const current = await currentSession(cookieOf(breached)).expect(200);
      expect(sessionBody.parse(current.body).passwordCheck).toBe('breached');

      const email = freshEmail();
      await register({ email, password: TEST_PASSWORD }).expect(201);
      const compliant = await signIn(email, TEST_PASSWORD).expect(200);
      expect(authBody.parse(compliant.body).session.passwordCheck).toBeNull();
    });

    it('records no check for an incorrect password', async () => {
      const seeded = await seedBreachedAccount();
      await signIn(seeded.email, `${BREACHED}-wrong`).expect(401);

      const [{ total }] = await db
        .select({ total: count() })
        .from(sessions)
        .where(eq(sessions.userId, seeded.id));

      expect(total).toBe(0);
    });

    it('checks a registered password through sign-in against stored words', async () => {
      const email = `ada${randomUUID().replaceAll('-', '')}@example.com`;

      const hash = await app
        .get<PasswordService>(PasswordService)
        .hash(`${TEST_PASSWORD}-ADA`);

      await db.insert(users).values({ email, name: 'Ada', password: hash });
      const response = await signIn(email, `${TEST_PASSWORD}-ADA`).expect(200);

      expect(authBody.parse(response.body).session.passwordCheck).toBeNull();
    });

    it('clears the current session after a password change and removes the others', async () => {
      const seeded = await seedBreachedAccount();
      const first = await signIn(seeded.email, BREACHED).expect(200);
      const sibling = await signIn(seeded.email, BREACHED).expect(200);

      const changed = await change(cookieOf(first), {
        currentPassword: BREACHED,
        newPassword: TEST_PASSWORD,
      }).expect(200);

      expect(sessionBody.parse(changed.body).passwordCheck).toBeNull();

      const current = await currentSession(cookieOf(changed)).expect(200);
      expect(sessionBody.parse(current.body).passwordCheck).toBeNull();
      await currentSession(cookieOf(sibling)).expect(401);

      const signedInAgain = await signIn(seeded.email, TEST_PASSWORD).expect(
        200,
      );

      expect(
        authBody.parse(signedInAgain.body).session.passwordCheck,
      ).toBeNull();
    });

    it('reports a session stored without a check as no warning', async () => {
      const email = freshEmail();
      await register({ email, password: TEST_PASSWORD }).expect(201);
      const [user] = await userRows(email);
      const tokens = app.get<SessionTokenService>(SessionTokenService);
      const token = tokens.generateToken();

      await db.insert(sessions).values({
        userId: user.id,
        tokenHash: tokens.hashToken(token),
        expires: new Date(Date.now() + 60_000),
      });

      const current = await currentSession(`stead_session=${token}`).expect(
        200,
      );

      expect(sessionBody.parse(current.body).passwordCheck).toBeNull();
    });

    it('lists no warning state of another user', async () => {
      const a = await seedBreachedAccount();
      const b = await seedBreachedAccount();
      const signedA = await signIn(a.email, BREACHED).expect(200);
      const signedB = await signIn(b.email, BREACHED).expect(200);

      const listed = await request(http)
        .get('/auth/v1/sessions')
        .set('Cookie', cookieOf(signedA))
        .expect(200);

      expect(
        sessionsBody.parse(listed.body).sessions.map((row) => row.id),
      ).toEqual([authBody.parse(signedA.body).session.id]);
      expect(listed.text).not.toContain(
        authBody.parse(signedB.body).session.id,
      );
    });

    it('stores only the four rule values', async () => {
      const seeded = await seedBreachedAccount();
      const signed = await signIn(seeded.email, BREACHED).expect(200);

      const rejected = db
        .execute(
          sql`update sessions set password_check = 'weak' where id = ${authBody.parse(signed.body).session.id}`,
        )
        .catch(pgErrorCode);

      await expect(rejected).resolves.toBe('23514');
    });
  });

  describe('device summary', () => {
    it('summarizes the creation and activity User-Agent values', async () => {
      const email = freshEmail();

      const registered = await request(http)
        .post('/auth/v1/register')
        .set('X-Forwarded-For', freshIp())
        .set('User-Agent', IPHONE)
        .send({ email, password: TEST_PASSWORD })
        .expect(201);

      expect(authBody.parse(registered.body).session.device).toEqual({
        browser: 'Safari',
        browserVersion: '18',
        os: 'iOS',
        osVersion: '18.2',
        deviceType: 'mobile',
      });
      expect(authBody.parse(registered.body).session.activityDevice).toBeNull();

      const hash = app
        .get<SessionTokenService>(SessionTokenService)
        .hashToken(cookieOf(registered).slice('stead_session='.length));

      await db
        .update(sessions)
        .set({
          userAgent: 'curl/8.5.0',
          activityAt: new Date(),
          activityUserAgent: IPHONE,
        })
        .where(eq(sessions.tokenHash, hash));

      const current = await currentSession(cookieOf(registered)).expect(200);
      expect(sessionBody.parse(current.body).userAgent).toBe('curl/8.5.0');
      expect(sessionBody.parse(current.body).device).toBeNull();
      expect(sessionBody.parse(current.body).activityDevice).toMatchObject({
        browser: 'Safari',
      });
    });
  });
});

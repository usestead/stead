/**
 * HTTP-boundary tests for Connect and the owner completion: the owner comes
 * only from the session, a login of another owner is not found, and a request
 * cannot name a Machine or a root (add-owner-mcp-oauth T8, C3).
 */
import { randomBytes } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';
import { Test } from '@nestjs/testing';
import postgres, { type Sql } from 'postgres';
import request from 'supertest';
import { z } from 'zod';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { parseCredentialKeys } from '../credential-store/credential-keys';
import { OwnerMcpLogins } from '../credential-store/mcp-grants';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { asOwner } from '../testing/owner-grant-rows';
import { cookieOf, expectRegisteredUserId } from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';

const STATE = `o.state-of-owner-a-${crypto.randomUUID()}`;

describe('owner MCP logins (HTTP)', () => {
  let app: INestApplication<import('http').Server>;
  let http: import('http').Server;
  let sql: Sql;
  const tag = Date.now();
  let cookieA = '';
  let cookieB = '';
  let userA = '';
  let userB = '';
  let bindingA = '';
  let chatA = '';

  async function register(email: string) {
    const res = await request(http)
      .post('/auth/v1/register')
      .send({ email, password: TEST_PASSWORD, name: 'Login Owner' });

    const body: unknown = res.body;
    expectRegisteredUserId(body);

    return { cookie: cookieOf(res), userId: body.user.id };
  }

  const complete = (
    body: { readonly code: string; readonly state: string },
    cookie?: string,
  ) => {
    const req = request(http).post('/api/v1/mcp/oauth/complete').send(body);

    return cookie === undefined ? req : req.set('Cookie', cookie);
  };

  const loginsOfA = () =>
    asOwner(
      sql,
      userA,
      (tx) =>
        tx<
          Array<{ claimed: boolean }>
        >`select claimed_at is not null as claimed from mcp_oauth_logins`,
    );

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .compile();

    app = mod.createNestApplication();
    configureApp(app);
    await app.listen(0);
    http = app.getHttpServer();
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 2,
    });

    const a = await register(`mcp-logins-a-${tag}@test.com`);
    cookieA = a.cookie;
    userA = a.userId;
    const b = await register(`mcp-logins-b-${tag}@test.com`);
    cookieB = b.cookie;
    userB = b.userId;

    // Its own key: the installation of the test may configure none.
    const logins = new OwnerMcpLogins(
      drizzle({ client: sql }),
      parseCredentialKeys([randomBytes(32).toString('base64')]),
    );

    await logins.start({
      ownerUserId: userA,
      state: STATE,
      serverName: 'docs',
      resource: 'https://mcp.example/mcp',
      issuer: 'https://auth.example',
      issuerMetadata: {
        issuer: 'https://auth.example',
        authorization_endpoint: 'https://auth.example/authorize',
        token_endpoint: 'https://auth.example/token',
        response_types_supported: ['code'],
      },
      client: {
        source: 'document',
        clientId: 'client-1',
        redirectUri: 'https://stead.example/oauth/mcp/callback',
        tokenEndpointAuthMethod: 'none',
      },
      codeVerifier: 'verifier-a',
      digest: { digest: 'd'.repeat(64), keyId: 'k' },
      target: { machine: 'devl', rootPath: '/srv/work' },
      expiresAt: new Date(Date.now() + 600_000),
    });

    const [binding] = await asOwner(
      sql,
      userA,
      (tx) =>
        tx<Array<{ id: string }>>`INSERT INTO mcp_grant_bindings
          (owner_user_id, machine, root_path, server_name, resource, issuer, definition_digest, digest_key_id)
          VALUES (${userA}, 'devl', '/srv/work', 'docs', 'https://mcp.example/mcp', 'https://auth.example', 'd', 'k')
          RETURNING id`,
    );

    bindingA = binding?.id ?? '';
    chatA = crypto.randomUUID();

    await asOwner(
      sql,
      userA,
      (tx) =>
        tx`INSERT INTO chats (id, owner_user_id, title, workspace_root, workspace_executor_id)
          VALUES (${chatA}, ${userA}, 'Workspace Chat', 'machine://devl/srv/work', 'devl')`,
    );
  });

  afterAll(async () => {
    await sql?.end();
    await app?.close();
  });

  it('No session on an owner login: the completion fails and stores no grant', async () => {
    await complete({ code: 'code-1', state: STATE }).expect(401);

    await expect(loginsOfA()).resolves.toEqual([{ claimed: false }]);
  });

  it('Another user completes an owner login: it finds no login', async () => {
    const res = await complete({ code: 'code-1', state: STATE }, cookieB)
      .expect(404)
      .expect('Cache-Control', 'no-store');

    expect(res.body).toMatchObject({ reason: 'login_not_found' });
    expect(JSON.stringify(res.body)).not.toContain('code-1');
    await expect(loginsOfA()).resolves.toEqual([{ claimed: false }]);
  });

  it('A forged owner prefix finds no login', async () => {
    const res = await complete(
      { code: 'code-1', state: 'o.forged' },
      cookieA,
    ).expect(404);

    expect(res.body).toMatchObject({ reason: 'login_not_found' });
    await expect(loginsOfA()).resolves.toEqual([{ claimed: false }]);
  });

  it('Connect needs a session and a Chat of the caller', async () => {
    const body = { chatId: crypto.randomUUID(), server: 'docs' };

    await request(http).post('/api/v1/me/mcp/connect').send(body).expect(401);
    await request(http)
      .post('/api/v1/me/mcp/connect')
      .set('Cookie', cookieA)
      .send(body)
      .expect(404);
  });

  it('Connect for a Chat of another owner finds nothing and starts no login', async () => {
    const res = await request(http)
      .post('/api/v1/me/mcp/connect')
      .set('Cookie', cookieB)
      .send({ chatId: chatA, server: 'docs' })
      .expect(404);

    expect(JSON.stringify(res.body)).not.toContain('authorizationUrl');

    await expect(
      asOwner(sql, userB, (tx) => tx`select id from mcp_oauth_logins`),
    ).resolves.toHaveLength(0);
    await expect(loginsOfA()).resolves.toEqual([{ claimed: false }]);
  });

  it('A request names another root: the request is refused and starts no login', async () => {
    await request(http)
      .post('/api/v1/me/mcp/connect')
      .set('Cookie', cookieA)
      .send({
        chatId: crypto.randomUUID(),
        server: 'docs',
        machine: 'other',
        root: '/elsewhere',
      })
      .expect(400);

    await expect(loginsOfA()).resolves.toEqual([{ claimed: false }]);
  });

  it('Connect from a binding of another owner finds nothing', async () => {
    await request(http)
      .post(`/api/v1/me/mcp/bindings/${bindingA}/connect`)
      .set('Cookie', cookieB)
      .expect(404);
    await request(http)
      .post(`/api/v1/me/mcp/bindings/${bindingA}/connect`)
      .expect(401);
  });

  it('Connect on a declaration of another owner finds nothing and starts no login', async () => {
    const [declaration] = await asOwner(
      sql,
      userA,
      (tx) =>
        tx<Array<{ id: string }>>`INSERT INTO mcp_owner_servers
          (owner_user_id, name, url, auth_mode)
          VALUES (${userA}, 'tasks', 'https://tasks.example/mcp', 'oauth')
          RETURNING id`,
    );

    const connect = `/api/v1/me/mcp/servers/${declaration?.id}/connect`;

    await request(http).post(connect).set('Cookie', cookieB).expect(404);
    await request(http).post(connect).expect(401);

    await expect(
      asOwner(sql, userB, (tx) => tx`select id from mcp_oauth_logins`),
    ).resolves.toHaveLength(0);
    await expect(loginsOfA()).resolves.toEqual([{ claimed: false }]);
  });

  it('An owner lists only own bindings', async () => {
    const bindings = '/api/v1/me/mcp/bindings';

    const own = await request(http)
      .get(bindings)
      .set('Cookie', cookieA)
      .expect(200);

    expect(own.body).toMatchObject({
      bindings: [{ id: bindingA, state: 'not stored' }],
    });
    // The digest of an entry stays on the server.
    expect(JSON.stringify(own.body)).not.toMatch(/digest/i);

    await request(http)
      .get(bindings)
      .set('Cookie', cookieB)
      .expect(200, { bindings: [] });
    await request(http).get(bindings).expect(401);
  });

  it('A binding needs a session and a Chat of the caller to confirm', async () => {
    const body = {
      chatId: chatA,
      root: 'machine://devl/srv/work',
      server: 'docs',
      resource: 'https://mcp.example/mcp',
      issuer: 'https://auth.example',
      digest: 'd'.repeat(64),
      digestKeyId: 'k',
    };

    await request(http).post('/api/v1/me/mcp/bindings').send(body).expect(401);
    await request(http)
      .post('/api/v1/me/mcp/bindings')
      .set('Cookie', cookieB)
      .send(body)
      .expect(404);
  });

  it('Another owner cannot disconnect a binding of A, and the disconnect of A deletes its pending login', async () => {
    const bindingsOfA = () =>
      asOwner(
        sql,
        userA,
        (tx) => tx<Array<{ id: string }>>`select id from mcp_grant_bindings`,
      );

    await request(http)
      .delete(`/api/v1/me/mcp/bindings/${bindingA}`)
      .set('Cookie', cookieB)
      .expect(404);
    await expect(bindingsOfA()).resolves.toEqual([{ id: bindingA }]);

    await request(http)
      .delete(`/api/v1/me/mcp/bindings/${bindingA}`)
      .set('Cookie', cookieA)
      .expect(204);
    await expect(bindingsOfA()).resolves.toEqual([]);
    await expect(loginsOfA()).resolves.toEqual([]);
  });
});

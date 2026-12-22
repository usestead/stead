/**
 * HTTP-boundary tests for /api/v1/me/mcp/grants: the owner comes only from
 * the session, and another owner's grant id reads as an unknown id (T8).
 */
import { randomBytes } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import postgres, { type Sql } from 'postgres';
import request from 'supertest';
import { z } from 'zod';

import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { parseCredentialKeys } from '../credential-store/credential-keys';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { grantSecret } from '../testing/mcp-grant-fixtures';
import { asOwner, insertOwnerGrant } from '../testing/owner-grant-rows';
import { cookieOf, expectRegisteredUserId } from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';

describe('/api/v1/me/mcp/grants (HTTP)', () => {
  let app: INestApplication<import('http').Server>;
  let http: import('http').Server;
  let sql: Sql;
  const tag = Date.now();
  let cookieA = '';
  let cookieB = '';
  let userA = '';
  let grantA = '';
  // A key no process here holds: a disconnect deletes the row and revokes nothing.
  const ring = parseCredentialKeys([randomBytes(32).toString('base64')]);

  async function register(email: string) {
    const res = await request(http)
      .post('/auth/v1/register')
      .send({ email, password: TEST_PASSWORD, name: 'Grant Owner' });

    const body: unknown = res.body;
    expectRegisteredUserId(body);

    return { cookie: cookieOf(res), userId: body.user.id };
  }

  const list = (cookie: string, query = '') =>
    request(http).get(`/api/v1/me/mcp/grants${query}`).set('Cookie', cookie);

  const disconnect = (cookie: string, id: string) =>
    request(http).delete(`/api/v1/me/mcp/grants/${id}`).set('Cookie', cookie);

  const storedGrantIds = (ownerUserId: string) =>
    asOwner(
      sql,
      ownerUserId,
      (tx) => tx<Array<{ id: string }>>`select id from stored_credentials`,
    );

  const statesOfA = async () => {
    const res = await request(http)
      .get('/api/v1/me/mcp/servers')
      .set('Cookie', cookieA)
      .expect(200);

    return z
      .object({ servers: z.array(z.object({ state: z.string() })) })
      .parse(res.body)
      .servers.map(({ state }) => state);
  };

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

    const a = await register(`mcp-grants-a-${tag}@test.com`);
    cookieA = a.cookie;
    userA = a.userId;
    cookieB = (await register(`mcp-grants-b-${tag}@test.com`)).cookie;
    grantA = await insertOwnerGrant(sql, {
      ownerUserId: userA,
      ring,
      secret: grantSecret(),
    });
  });

  afterAll(async () => {
    await sql?.end();
    await app?.close();
  });

  it('An owner sees only own grants', async () => {
    const own = await list(cookieA).expect(200);

    expect(own.body).toEqual({
      grants: [
        {
          id: grantA,
          resource: 'https://mcp.example/mcp',
          issuer: 'https://auth.example',
          state: 'key missing',
          expiresAt: null,
        },
      ],
    });

    await expect(list(cookieB).expect(200)).resolves.toMatchObject({
      body: { grants: [] },
    });
  });

  it('a request field named app.credential_system changes nothing', async () => {
    const res = await list(
      cookieB,
      `?app.credential_system=1&app.current_user_id=${userA}`,
    ).expect(200);

    expect(res.body).toEqual({ grants: [] });
  });

  it('another owner cannot disconnect a grant of A, which reads as unknown', async () => {
    await disconnect(cookieB, grantA).expect(404);
    await disconnect(cookieB, crypto.randomUUID()).expect(404);

    await expect(storedGrantIds(userA)).resolves.toEqual([{ id: grantA }]);
  });

  it('needs a session', async () => {
    await request(http).get('/api/v1/me/mcp/grants').expect(401);
    await request(http).delete(`/api/v1/me/mcp/grants/${grantA}`).expect(401);
  });

  it('Two declarations show one grant, and a deleted declaration keeps it', async () => {
    const declared = await asOwner(
      sql,
      userA,
      (tx) =>
        tx<Array<{ id: string }>>`INSERT INTO mcp_owner_servers
          (owner_user_id, name, url, auth_mode, resource, issuer)
          SELECT ${userA}, name, 'https://mcp.example/mcp', 'oauth',
            'https://mcp.example/mcp', 'https://auth.example'
          FROM unnest(ARRAY['one', 'three', 'two']) AS name
          RETURNING id`,
    );

    await expect(statesOfA()).resolves.toEqual([
      'needs login',
      'needs login',
      'needs login',
    ]);

    await request(http)
      .delete(`/api/v1/me/mcp/servers/${declared[1]?.id}`)
      .set('Cookie', cookieA)
      .expect(204);

    await expect(storedGrantIds(userA)).resolves.toEqual([{ id: grantA }]);
    await expect(statesOfA()).resolves.toEqual(['needs login', 'needs login']);
  });

  it('the owner disconnects the grant; a lost key revokes nothing', async () => {
    await asOwner(
      sql,
      userA,
      (tx) => tx`INSERT INTO mcp_grant_bindings
          (owner_user_id, machine, root_path, server_name, resource, issuer, definition_digest, digest_key_id)
          VALUES (${userA}, 'devl', '/srv/work', 'docs', 'https://mcp.example/mcp', 'https://auth.example', 'd', 'k')`,
    );

    const res = await disconnect(cookieA, grantA).expect(200);

    expect(res.body).toEqual({ revocation: 'not_attempted' });
    await expect(storedGrantIds(userA)).resolves.toEqual([]);
    await disconnect(cookieA, grantA).expect(404);

    // Both declarations need a login again, and the binding of the grant is gone.
    await expect(statesOfA()).resolves.toEqual(['not stored', 'not stored']);
    await request(http)
      .get('/api/v1/me/mcp/bindings')
      .set('Cookie', cookieA)
      .expect(200, { bindings: [] });
  });
});

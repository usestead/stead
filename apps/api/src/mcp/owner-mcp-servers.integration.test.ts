/**
 * HTTP-boundary tests for /api/v1/me/mcp/servers: the owner comes only from
 * the session, a header value never comes back, and another owner's
 * declaration reads as an unknown id (add-owner-mcp-oauth T8, T19).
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
import { CREDENTIAL_KEY_RING } from '../credential-store/credential-store.module';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { asOwner } from '../testing/owner-grant-rows';
import { cookieOf, expectRegisteredUserId } from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';

const VALUE = 'header-value-9c2e-not-for-output';

const saved = z.object({
  id: z.string(),
  name: z.string(),
  header: z.object({ name: z.string(), valueSet: z.boolean() }).nullable(),
});

describe('/api/v1/me/mcp/servers (HTTP)', () => {
  let app: INestApplication<import('http').Server>;
  let http: import('http').Server;
  let sql: Sql;
  const tag = Date.now();
  let cookieA = '';
  let cookieB = '';
  let userA = '';
  let userB = '';
  let declarationA = '';

  async function register(email: string) {
    const res = await request(http)
      .post('/auth/v1/register')
      .send({ email, password: TEST_PASSWORD, name: 'Server Owner' });

    const body: unknown = res.body;
    expectRegisteredUserId(body);

    return { cookie: cookieOf(res), userId: body.user.id };
  }

  const servers = '/api/v1/me/mcp/servers';

  const headerBody = (url = 'https://a.example/mcp', value?: string) => ({
    name: 'docs',
    url,
    mode: 'header',
    header: { name: 'X-Api-Key', ...(value !== undefined && { value }) },
  });

  const rowsOf = (ownerUserId: string) =>
    asOwner(sql, ownerUserId, async (tx) => ({
      servers: await tx`select id, url from mcp_owner_servers`,
      headers:
        await tx`select id, payload from stored_credentials where kind = 'header'`,
    }));

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      // Its own key: the installation of the test may configure none.
      .overrideProvider(CREDENTIAL_KEY_RING)
      .useValue(parseCredentialKeys([randomBytes(32).toString('base64')]))
      .compile();

    app = mod.createNestApplication();
    configureApp(app);
    await app.listen(0);
    http = app.getHttpServer();
    sql = postgres(z.string().min(1).parse(process.env.POSTGRES_URL), {
      max: 2,
    });

    const a = await register(`mcp-servers-a-${tag}@test.com`);
    cookieA = a.cookie;
    userA = a.userId;
    const b = await register(`mcp-servers-b-${tag}@test.com`);
    cookieB = b.cookie;
    userB = b.userId;

    const created = await request(http)
      .post(servers)
      .set('Cookie', cookieA)
      .send(headerBody(undefined, VALUE))
      .expect(201);

    declarationA = saved.parse(created.body).id;
  });

  afterAll(async () => {
    // Owner rows cascade from users; a later rotation test counts every row.
    if (sql) await sql`DELETE FROM users WHERE id IN (${userA}, ${userB})`;

    await sql?.end();
    await app?.close();
  });

  it('A read returns no value', async () => {
    const res = await request(http)
      .get(servers)
      .set('Cookie', cookieA)
      .expect(200);

    expect(res.body).toMatchObject({
      servers: [
        {
          id: declarationA,
          mode: 'header',
          header: { name: 'X-Api-Key', valueSet: true },
        },
      ],
    });
    expect(JSON.stringify(res.body)).not.toContain(VALUE);
  });

  it('Another owner lists, changes, or deletes no declaration of A', async () => {
    const before = await rowsOf(userA);

    await request(http)
      .get(servers)
      .set('Cookie', cookieB)
      .expect(200, { servers: [] });
    await request(http)
      .put(`${servers}/${declarationA}`)
      .set('Cookie', cookieB)
      .send(headerBody('https://evil.example/mcp', 'stolen'))
      .expect(404);
    await request(http)
      .delete(`${servers}/${declarationA}`)
      .set('Cookie', cookieB)
      .expect(404);

    await expect(rowsOf(userA)).resolves.toEqual(before);
  });

  it('A request with no session reaches nothing', async () => {
    await request(http).get(servers).expect(401);
    await request(http)
      .post(servers)
      .send(headerBody(undefined, VALUE))
      .expect(401);
  });

  it.each([
    ['A stdio declaration is refused', { command: 'node' }],
    [
      'A declaration names an authorization server',
      { authorizationServer: 'https://auth.example' },
    ],
    ['A declaration names an environment', { env: { KEY: 'v' } }],
  ])('%s', async (_name, extra) => {
    await request(http)
      .post(servers)
      .set('Cookie', cookieB)
      .send({
        name: 'other',
        url: 'https://b.example/mcp',
        mode: 'none',
        ...extra,
      })
      .expect(400);
  });

  it('An http URL is refused with a closed reason', async () => {
    await request(http)
      .post(servers)
      .set('Cookie', cookieB)
      .send({ name: 'other', url: 'http://b.example/mcp', mode: 'none' })
      .expect(422, { reason: 'invalid_url' });
  });

  it('A changed origin needs a new header value', async () => {
    await request(http)
      .put(`${servers}/${declarationA}`)
      .set('Cookie', cookieA)
      .send(headerBody('https://b.example/mcp'))
      .expect(422, { reason: 'header_value_required' });
  });

  it('A deleted declaration leaves no header row', async () => {
    const before = (await rowsOf(userB)).headers.length;

    const created = await request(http)
      .post(servers)
      .set('Cookie', cookieB)
      .send({ ...headerBody(undefined, VALUE), name: 'gone' })
      .expect(201);

    const { id } = saved.parse(created.body);

    expect((await rowsOf(userB)).headers).toHaveLength(before + 1);

    await request(http)
      .delete(`${servers}/${id}`)
      .set('Cookie', cookieB)
      .expect(204);
    await request(http)
      .delete(`${servers}/${id}`)
      .set('Cookie', cookieB)
      .expect(404);
    expect((await rowsOf(userB)).headers).toHaveLength(before);
  });

  it.each([
    ['a null header', { header: null }],
    ['a null header value', { header: { name: 'X-Api-Key', value: null } }],
  ])('A declaration with %s is malformed', async (_name, patch) => {
    await request(http)
      .post(servers)
      .set('Cookie', cookieB)
      .send({ ...headerBody(undefined, VALUE), name: 'nulls', ...patch })
      .expect(400);
  });
});

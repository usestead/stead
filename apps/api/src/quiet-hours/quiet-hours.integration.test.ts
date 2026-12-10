/**
 * HTTP-boundary tests for /api/v1/me/quiet-hours: owner-scoped set, replace,
 * and clear, identity taken solely from the session, and the bound rules
 * rejected with a field-naming 400.
 */

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../app.module';
import { CanonicalSearchCoverageService } from '../search/canonical-search-activation.service';
import { configureApp } from '../app.setup';
import { cookieOf, expectRegisteredUserId } from '../testing/support';
import { TEST_PASSWORD } from '../testing/test-password';

describe('/api/v1/me/quiet-hours (HTTP)', () => {
  let app: INestApplication<import('http').Server>;
  let http: import('http').Server;
  const tag = Date.now();
  let cookieA = '';
  let cookieB = '';
  let userAId = '';

  async function register(email: string, name: string) {
    const res = await request(http)
      .post('/auth/v1/register')
      .send({ email, password: TEST_PASSWORD, name });

    const body: unknown = res.body;
    expectRegisteredUserId(body);

    return { cookie: cookieOf(res), userId: body.user.id };
  }

  const get = (cookie: string) =>
    request(http).get('/api/v1/me/quiet-hours').set('Cookie', cookie);

  const put = (cookie: string, body: Record<string, number | string>) =>
    request(http)
      .put('/api/v1/me/quiet-hours')
      .set('Cookie', cookie)
      .send(body);

  const clear = (cookie: string) =>
    request(http).delete('/api/v1/me/quiet-hours').set('Cookie', cookie);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .compile();

    app = mod.createNestApplication();
    configureApp(app);
    await app.listen(0);
    http = app.getHttpServer();

    const a = await register(`quiet-hours-a-${tag}@test.com`, 'Owner A');
    cookieA = a.cookie;
    userAId = a.userId;
    cookieB = (await register(`quiet-hours-b-${tag}@test.com`, 'Owner B'))
      .cookie;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('reports no window for an owner who never set one', async () => {
    const res = await get(cookieA).expect(200);

    expect(res.body).toEqual({ window: null });
  });

  it('sets a window, replaces it, clears it, and clears it again', async () => {
    const set = await put(cookieA, {
      startMinute: 1380,
      endMinute: 420,
    }).expect(200);

    expect(set.body).toEqual({ window: { startMinute: 1380, endMinute: 420 } });
    expect((await get(cookieA).expect(200)).body).toEqual(set.body);

    const replaced = await put(cookieA, {
      startMinute: 60,
      endMinute: 480,
    }).expect(200);

    expect(replaced.body).toEqual({
      window: { startMinute: 60, endMinute: 480 },
    });
    expect((await get(cookieA).expect(200)).body).toEqual(replaced.body);

    await clear(cookieA).expect(204);
    expect((await get(cookieA).expect(200)).body).toEqual({ window: null });
    await clear(cookieA).expect(204);
  });

  it('rejects equal bounds with 422 and keeps the stored window', async () => {
    await put(cookieA, { startMinute: 1380, endMinute: 420 }).expect(200);

    const res = await put(cookieA, { startMinute: 420, endMinute: 420 }).expect(
      422,
    );

    expect(JSON.stringify(res.body)).toContain('endMinute');
    expect((await get(cookieA).expect(200)).body).toEqual({
      window: { startMinute: 1380, endMinute: 420 },
    });

    await clear(cookieA).expect(204);
  });

  it.each([
    ['off the grid', { startMinute: 1, endMinute: 420 }, 'startMinute'],
    ['out of range', { startMinute: 1380, endMinute: 1440 }, 'endMinute'],
    ['a missing field', { startMinute: 1380 }, 'endMinute'],
  ])('rejects %s and keeps the stored window', async (_, body, field) => {
    await put(cookieA, { startMinute: 1380, endMinute: 420 }).expect(200);

    const res = await put(cookieA, body).expect(400);

    expect(JSON.stringify(res.body)).toContain(field);
    expect((await get(cookieA).expect(200)).body).toEqual({
      window: { startMinute: 1380, endMinute: 420 },
    });

    await clear(cookieA).expect(204);
  });

  it('scopes to the session: one owner never sees or changes another window', async () => {
    await put(cookieA, { startMinute: 1380, endMinute: 420 }).expect(200);

    expect((await get(cookieB).expect(200)).body).toEqual({ window: null });

    await put(cookieB, { startMinute: 120, endMinute: 360 }).expect(200);
    await clear(cookieB).expect(204);

    expect((await get(cookieA).expect(200)).body).toEqual({
      window: { startMinute: 1380, endMinute: 420 },
    });

    await clear(cookieA).expect(204);
  });

  it('rejects a client-supplied user id rather than targeting that user', async () => {
    await put(cookieB, {
      userId: userAId,
      startMinute: 120,
      endMinute: 360,
    }).expect(400);

    expect((await get(cookieA).expect(200)).body).toEqual({ window: null });
  });

  it('denies an unauthenticated caller on every verb', async () => {
    await request(http).get('/api/v1/me/quiet-hours').expect(401);
    await request(http)
      .put('/api/v1/me/quiet-hours')
      .send({ startMinute: 1380, endMinute: 420 })
      .expect(401);
    await request(http).delete('/api/v1/me/quiet-hours').expect(401);
  });
});

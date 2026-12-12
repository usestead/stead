import type { Server } from 'node:http';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import request from 'supertest';

import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { ChatsRepository } from '../../chats/chats-repository';
import { githubPullRequestObservations } from '../../db/schema';
import { TenantDbService } from '../../db/tenant-db.service';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { ModelsService } from '../../models/models.service';
import { githubPullRequestMonitorJobSchema } from '../../queue/generated/queue-protocol';
import { CanonicalSearchCoverageService } from '../../search/canonical-search-activation.service';
import { pullRequestNode } from '../../testing/github-pull-request-api';
import {
  FakeModelsService,
  cookieOf,
  expectRegisteredUserId,
} from '../../testing/support';
import { TEST_PASSWORD } from '../../testing/test-password';
import { baselineCi } from './classify';
import { GithubPullRequestObserver } from './observer';
import { projectionSchema, toSnapshot } from './snapshot';
import { GithubMonitorStore, inSystemLane, writeObservation } from './store';

if (process.env['TEST_DATABASE_URL'] === undefined)
  throw new Error('Run this suite with pnpm --filter api test:integration.');

vi.setConfig({ testTimeout: 60_000 });

describe('GET /chats/:chatId/monitors for a pull request', () => {
  let app: INestApplication<Server>;
  let http: Server;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    // The monitor and a read of the URL must both be allowed to list it.
    const instanceConfig = new InstanceConfigService();
    instanceConfig.config.tools.allowed = ['monitor', 'read'];
    instanceConfig.config.tools.permissions = {
      monitor: { allow: true },
      read: { allow: true },
    };

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .overrideProvider(ModelsService)
      .useValue(new FakeModelsService())
      .overrideProvider(InstanceConfigService)
      .useValue(instanceConfig)
      .compile();

    app = mod.createNestApplication();
    configureApp(app);
    await app.listen(0);
    http = app.getHttpServer();
    tenantDb = app.get(TenantDbService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('keeps the last gap visible after a silent recovery', async () => {
    const registered = await request(http)
      .post('/auth/v1/register')
      .send({
        email: `pr-monitors-${Date.now()}@example.com`,
        password: TEST_PASSWORD,
        name: 'Owner',
      });

    const body: unknown = registered.body;
    expectRegisteredUserId(body);

    const ownerUserId = body.user.id;
    const cookie = cookieOf(registered);
    const credentialKey = `api-${crypto.randomUUID()}`;
    const prNodeId = `PR_${crypto.randomUUID()}`;

    const snapshot = toSnapshot(projectionSchema.parse(pullRequestNode()), {
      now: new Date(Date.now() - 1_200_000),
    });

    const jobs: Array<{ id: string; kind: string; due: number }> = [];

    const observer = new GithubPullRequestObserver(
      tenantDb,
      {
        enqueue: (_queue, payload) => {
          jobs.push(githubPullRequestMonitorJobSchema.parse(payload));

          return Promise.resolve(null);
        },
      },
      () => true,
    );

    const monitor = await tenantDb.runAs(ownerUserId, async (tx) => {
      const chat = await new ChatsRepository(tx).create({
        ownerUserId,
        title: 'monitors',
      });

      const result = await new GithubMonitorStore(tx).arm({
        scope: { chatId: chat.id, ownerUserId },
        credentialKey,
        snapshot,
        nodeId: prNodeId,
        seconds: 600,
        readAt: new Date(),
        ci: baselineCi(snapshot),
      });

      if (result.state !== 'armed') throw new Error('arm failed');

      await observer.arrange(tx, result.monitor);

      return result.monitor;
    });

    const observe = async () => {
      const job = jobs.findLast(
        (entry) => entry.id === monitor.id && entry.kind === 'observe',
      );

      if (job === undefined) throw new Error('no observe job');
      await observer.observe(githubPullRequestMonitorJobSchema.parse(job));
    };

    const since = new Date(Date.now() - 60_000);
    const lastGood = new Date(since.getTime() - 60_000);

    await tenantDb.runAs(ownerUserId, (tx) =>
      inSystemLane(tx, () =>
        tx
          .update(githubPullRequestObservations)
          .set({
            failureReason: 'rate_limit',
            failureSince: since,
            observedAt: lastGood,
          })
          .where(eq(githubPullRequestObservations.prNodeId, prNodeId)),
      ),
    );
    await observe();

    await tenantDb.runAs(ownerUserId, (tx) =>
      inSystemLane(tx, () =>
        writeObservation(tx, {
          credentialKey,
          prNodeId,
          url: snapshot.url,
          snapshot,
          observedAt: new Date(),
          nextPollAt: new Date(),
        }),
      ),
    );
    await observe();

    const listed = await request(http)
      .get(`/api/v1/chats/${monitor.chatId}/monitors`)
      .set('Cookie', cookie)
      .expect(200);

    expect(listed.body).toMatchObject({
      items: [
        {
          id: monitor.id,
          sourceKind: 'github_pull_request',
          staleReason: null,
          gapReason: 'rate_limit',
          // The gap starts at the last good observation, not the failure.
          gapStart: lastGood.toISOString(),
        },
      ],
    });
  });
});

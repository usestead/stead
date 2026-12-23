/**
 * Host files of artifacts against a live database: what a job settlement
 * writes is what the next reconcile compares, so the reconcile reads no
 * content for it (tool-artifacts "Missing artifact files are restored").
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create } from '@bufbuild/protobuf';
import { JobSchema, JobState } from '@workspace/machine-protocol';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';

import { ChatsRepository } from '../../chats/chats-repository';
import { TenantDbService, bindOwnerRunner } from '../../db/tenant-db.service';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { BashJobRegistryRunStageService } from '../../jobs/bash-job-registry-run-stage.service';
import { ChatJobsRepository } from '../../jobs/chat-jobs.repository';
import { newChatJob } from '../../testing/chat-job-rows';
import { reserveArtifactSeq } from './artifact-writer';
import { ArtifactsRepository } from './artifacts-repository';
import { artifactDirectory, reconcileArtifactFiles } from './host-files';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];

if (!TEST_DB_URL) {
  throw new Error(
    'host-files.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

describe('artifact host files', () => {
  let sql: Sql;
  let tenantDb: TenantDbService;
  let owner: string;
  let temporaryRoot: string;

  beforeAll(async () => {
    sql = postgres(TEST_DB_URL, {
      ssl: /sslmode=require/.test(TEST_DB_URL) ? 'require' : false,
      max: 4,
    });
    tenantDb = new TenantDbService(drizzle({ client: sql }));
    owner = crypto.randomUUID();
    await sql`INSERT INTO users (id, name, email) VALUES (${owner}, 'A', ${`h-${owner}@t.com`})`;
  });

  afterAll(async () => {
    if (sql) {
      await sql`DELETE FROM users WHERE id = ${owner}`;
      await sql.end();
    }
  });

  beforeEach(async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), 'artifact-host-files-'));
    vi.stubEnv('TMPDIR', temporaryRoot);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(temporaryRoot, { recursive: true, force: true });
  });

  async function createChat(): Promise<string> {
    const chat = await tenantDb.runAs(owner, (tx) =>
      new ChatsRepository(tx).create({ ownerUserId: owner, title: 'Files' }),
    );

    return chat.id;
  }

  async function settleJob(chatId: string): Promise<number> {
    const seq = await reserveArtifactSeq(bindOwnerRunner(tenantDb, owner), {
      chatId,
      userId: owner,
    });

    const job = await tenantDb.runAs(owner, (tx) =>
      new ChatJobsRepository(tx).insert(
        newChatJob({ chatId, ownerUserId: owner, seq, delivery: 'foreground' }),
      ),
    );

    const service = new BashJobRegistryRunStageService(
      tenantDb,
      {
        config: {
          ...BUILT_IN_DEFAULTS,
          tools: { ...BUILT_IN_DEFAULTS.tools, allowed: ['bash'] },
          machines: { local: 'host', hosts: {} },
        },
      },
      { startOnSettlement: () => Promise.resolve() },
      { wakeForChatInTransaction: () => Promise.resolve(false) },
    );

    await service.settle(
      job,
      create(JobSchema, { state: JobState.SUCCEEDED, exitCode: 0 }),
      {
        stdout: 'settled output\n',
        stderr: '',
        truncated: false,
        truncatedStreams: { stdout: false, stderr: false },
      },
      false,
    );

    return seq;
  }

  it('reads no part content at the reconcile that follows a settlement', async () => {
    const chatId = await createChat();
    const seq = await settleJob(chatId);
    const content = vi.spyOn(ArtifactsRepository.prototype, 'findPartContent');

    await reconcileArtifactFiles({
      ownerDb: bindOwnerRunner(tenantDb, owner),
      userId: owner,
      chatId,
    });

    expect(content).not.toHaveBeenCalled();
    await expect(
      readFile(
        join(artifactDirectory(chatId), `bash-${seq}`, 'stdout.txt'),
        'utf8',
      ),
    ).resolves.toBe('settled output\n');
  });
});

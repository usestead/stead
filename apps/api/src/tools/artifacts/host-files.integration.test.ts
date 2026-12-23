/**
 * Host files of artifacts against a live database: what a job settlement
 * writes is what the next reconcile compares, so the reconcile reads no
 * content for it, and lost files come back in reads bounded by size
 * (tool-artifacts "Missing artifact files are restored").
 */

import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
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
import { compileTestPermissionPolicy } from '../../testing/tool-permission-policy';
import { bashTool } from '../bash';
import { type ToolContext, type ToolResult } from '../types';
import { reserveArtifactSeq, writeToolArtifact } from './artifact-writer';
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
  let stranger: string;
  let temporaryRoot: string;

  beforeAll(async () => {
    sql = postgres(TEST_DB_URL, {
      ssl: /sslmode=require/.test(TEST_DB_URL) ? 'require' : false,
      max: 4,
    });
    tenantDb = new TenantDbService(drizzle({ client: sql }));
    owner = crypto.randomUUID();
    stranger = crypto.randomUUID();

    for (const id of [owner, stranger]) {
      await sql`INSERT INTO users (id, name, email) VALUES (${id}, 'A', ${`h-${id}@t.com`})`;
    }
  });

  afterAll(async () => {
    if (sql) {
      await sql`DELETE FROM users WHERE id IN (${owner}, ${stranger})`;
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
    const content = vi.spyOn(ArtifactsRepository.prototype, 'findPartContents');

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

  /** One stored `bash` artifact, without host files. */
  function writeStreams(chatId: string, stdout: string) {
    return writeToolArtifact(
      bindOwnerRunner(tenantDb, owner),
      {
        chatId,
        userId: owner,
        runId: crypto.randomUUID(),
        toolCallId: crypto.randomUUID(),
        toolName: 'bash',
        complete: true,
        parts: [
          {
            name: 'stdout',
            contentType: 'text/plain',
            content: Buffer.from(stdout),
          },
          {
            name: 'stderr',
            contentType: 'text/plain',
            content: Buffer.from('warning\n'),
          },
        ],
      },
      { maxBytes: 8_388_608 },
    );
  }

  it('restores many lost files in one content read', async () => {
    const chatId = await createChat();
    const seqs: Array<number> = [];

    for (let index = 0; index < 15; index += 1) {
      seqs.push((await writeStreams(chatId, `output ${index}\n`)).seq);
    }

    const transactions = vi.spyOn(tenantDb, 'runAs');

    await reconcileArtifactFiles({
      ownerDb: bindOwnerRunner(tenantDb, owner),
      userId: owner,
      chatId,
    });

    // The part list, then one read for all 30 parts.
    expect(transactions).toHaveBeenCalledTimes(2);

    for (const [index, seq] of seqs.entries()) {
      const directory = join(artifactDirectory(chatId), `bash-${seq}`);

      await expect(
        readFile(join(directory, 'stdout.txt'), 'utf8'),
      ).resolves.toBe(`output ${index}\n`);
      await expect(
        readFile(join(directory, 'stderr.txt'), 'utf8'),
      ).resolves.toBe('warning\n');
    }
  });

  /** A host `bash` call whose command is `run`, at its start. */
  function bashContext(
    chatId: string,
    run: () => Promise<ToolResult>,
  ): ToolContext {
    return {
      configuredCredentials: [],
      userId: owner,
      chatId,
      ownerDb: bindOwnerRunner(tenantDb, owner),
      localMachine: 'host',
      defaultMachine: 'host',
      artifactHostFiles: true,
      permissionPolicy: compileTestPermissionPolicy(),
      bashJobs: { run, recheckJob: vi.fn() },
    };
  }

  it.each([
    { delivery: 'foreground', input: {} },
    { delivery: 'background', input: { async: true } },
  ])(
    'costs a $delivery bash call one listing when every file matches',
    async ({ input }) => {
      const chatId = await createChat();

      for (let index = 0; index < 5; index += 1) {
        await writeStreams(chatId, `output ${index}\n`);
      }

      const run = vi.fn(() => Promise.resolve({ status: 'success' as const }));
      const context = bashContext(chatId, run);
      await reconcileArtifactFiles(context);
      const transactions = vi.spyOn(tenantDb, 'runAs');

      const listing = vi.spyOn(
        ArtifactsRepository.prototype,
        'listChatPartFiles',
      );

      const content = vi.spyOn(
        ArtifactsRepository.prototype,
        'findPartContents',
      );

      await bashTool.execute(context, { command: 'printf ready', ...input });

      expect(run).toHaveBeenCalledOnce();
      expect(listing).toHaveBeenCalledOnce();
      expect(transactions).toHaveBeenCalledOnce();
      expect(content).not.toHaveBeenCalled();
    },
  );

  it('gives every parallel bash call of one step the whole file', async () => {
    const chatId = await createChat();
    // Large enough that a write in place takes longer than one read.
    const stored = Buffer.alloc(8_000_000, 'stored output\n');
    const { seq } = await writeStreams(chatId, stored.toString());
    const directory = join(artifactDirectory(chatId), `bash-${seq}`);
    const file = join(directory, 'stdout.txt');
    const seen: Array<boolean> = [];

    // Each command reads the file while other calls still repair it.
    const context = bashContext(chatId, async () => {
      seen.push((await readFile(file)).equals(stored));

      return { status: 'success' };
    });

    await reconcileArtifactFiles(context);
    await writeFile(file, 'changed');

    await Promise.all(
      Array.from({ length: 8 }, async () =>
        bashTool.execute(context, { command: 'printf ready' }),
      ),
    );

    expect(seen).toEqual(Array.from({ length: 8 }, () => true));
    expect((await readFile(file)).equals(stored)).toBe(true);
    expect((await readdir(directory)).toSorted()).toEqual([
      'stderr.txt',
      'stdout.txt',
    ]);
  });

  it('reads only the named parts of the given Chat, and only for its owner', async () => {
    const chatId = await createChat();
    const otherChatId = await createChat();
    const first = await writeStreams(chatId, 'first\n');
    const second = await writeStreams(chatId, 'second\n');
    const foreign = await writeStreams(otherChatId, 'other Chat\n');

    const wanted = [
      { artifactId: first.id, name: 'stdout' },
      { artifactId: second.id, name: 'stderr' },
      { artifactId: foreign.id, name: 'stdout' },
    ];

    const read = (userId: string) =>
      tenantDb.runAs(userId, (tx) =>
        new ArtifactsRepository(tx).findPartContents(chatId, wanted),
      );

    const rows = await read(owner);

    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          artifactId: first.id,
          name: 'stdout',
          content: Buffer.from('first\n'),
        },
        {
          artifactId: second.id,
          name: 'stderr',
          content: Buffer.from('warning\n'),
        },
      ]),
    );
    await expect(read(stranger)).resolves.toEqual([]);
  });
});

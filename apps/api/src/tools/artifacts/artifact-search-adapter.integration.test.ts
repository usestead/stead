import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ChatsRepository } from '../../chats/chats-repository';
import { TenantDbService, bindOwnerRunner } from '../../db/tenant-db.service';
import { compileToolPermissionMap } from '../permissions/compile-permissions';
import type { GrepReadAdmission } from '../search/core/grep-admission';
import type { SearchAdapterCall } from '../../sdk';
import type { ToolContext } from '../types';
import { ARTIFACT_SEARCH_ADAPTER } from './artifact-search-adapter';
import { artifactFindings } from './findings';
import { writeToolArtifact } from './artifact-writer';

const TEST_DB_URL = process.env['TEST_DATABASE_URL'];
const d = TEST_DB_URL ? describe : describe.skip;
const SECRET_FILE = '/home/u/secrets/key.ts';

const callAdmission: GrepReadAdmission = {
  admit: () => true,
  allows: () => true,
  refused: 0,
  recordRefusals: () => undefined,
};

d('artifact search adapter isolation', () => {
  let sql: Sql;
  let tenantDb: TenantDbService;
  let owner: string;
  let otherOwner: string;
  let chatId: string;
  let otherChatId: string;

  beforeAll(async () => {
    sql = postgres(TEST_DB_URL!, {
      ssl: /sslmode=require/.test(TEST_DB_URL!) ? 'require' : false,
      max: 4,
    });
    tenantDb = new TenantDbService(drizzle({ client: sql }));
    owner = crypto.randomUUID();
    otherOwner = crypto.randomUUID();
    await sql`INSERT INTO users (id, name, email) VALUES (${owner}, 'A', ${`a-${owner}@t.com`}), (${otherOwner}, 'B', ${`b-${otherOwner}@t.com`})`;
    chatId = await createChat(tenantDb, owner, 'Artifact source');
    otherChatId = await createChat(tenantDb, owner, 'Other Chat');
  });

  afterAll(async () => {
    if (sql) {
      await sql`DELETE FROM users WHERE id IN (${owner}, ${otherOwner})`;
      await sql.end();
    }
  });

  function contextWith(
    options: {
      readonly ownerId?: string;
      readonly identity?: string;
      readonly chat?: string;
      readonly policy?: ToolContext['permissionPolicy'];
    } = {},
  ): ToolContext {
    const userId = options.identity ?? options.ownerId ?? owner;

    return {
      configuredCredentials: [],
      userId,
      chatId: options.chat ?? chatId,
      ownerDb: bindOwnerRunner(tenantDb, userId),
      artifactReadable: true,
      permissionPolicy:
        options.policy ??
        compileToolPermissionMap(
          { read: { allow: true } },
          'artifact-search-test',
        ),
    };
  }

  async function writeSearchArtifact() {
    return writeToolArtifact(
      bindOwnerRunner(tenantDb, owner),
      {
        chatId,
        userId: owner,
        runId: crypto.randomUUID(),
        toolCallId: crypto.randomUUID(),
        toolName: 'search',
        complete: true,
        parts: [
          {
            contentType: 'text/markdown',
            content: Buffer.from(`## ${SECRET_FILE}\n1: secret needle\n`),
            findings: artifactFindings([
              {
                locators: [SECRET_FILE],
                rule: 'allow_only',
                start: 1,
                end: 2,
              },
            ]),
          },
        ],
      },
      { maxBytes: 1_048_576 },
    );
  }

  function searchCall(context: ToolContext, scope: string): SearchAdapterCall {
    return {
      context,
      scope,
      index: 0,
      args: { patterns: ['needle'], literal: true, ignoreCase: false },
      budget: {
        files: null,
        entries: null,
        bytes: 1_000_000,
        maxFileBytes: null,
        deadlineMs: 10_000,
        limit: 20,
        pageUnits: 20,
        fixedReserve: 0,
      },
      deadlineAt: Date.now() + 10_000,
      admission: callAdmission,
    };
  }

  it('A newly rejected source is withheld', async () => {
    const artifact = await writeSearchArtifact();

    const policy = compileToolPermissionMap(
      {
        read: {
          allow: true,
          reject: [{ field: 'path', regex: '^/home/u/secrets/' }],
        },
      },
      'artifact-search-rejected-source',
    );

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      searchCall(
        contextWith({ policy }),
        `artifact://${artifact.locator.slice('artifact://'.length)}`,
      ),
    );

    expect(result).toMatchObject({ outcome: 'complete', passages: [] });
  });

  it("Another Chat's artifact is not found", async () => {
    const artifact = await writeSearchArtifact();
    const scope = `artifact://${artifact.locator.slice('artifact://'.length)}`;

    const sameOwner = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      searchCall(contextWith({ chat: otherChatId }), scope),
    );

    const otherOwnerResult = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      searchCall(contextWith({ ownerId: otherOwner, chat: chatId }), scope),
    );

    expect(sameOwner).toMatchObject({
      outcome: 'unavailable',
      reason: 'not_found',
    });
    expect(otherOwnerResult).toMatchObject({
      outcome: 'unavailable',
      reason: 'not_found',
    });
  });

  it('does not query artifacts without an identity', async () => {
    const context = contextWith({ identity: '' });
    const run = vi.spyOn(context.ownerDb, 'run');

    const result = await ARTIFACT_SEARCH_ADAPTER.produce(
      'literal',
      searchCall(context, 'artifact://search-1'),
    );

    expect(result).toMatchObject({
      outcome: 'unavailable',
      reason: 'not_found',
    });
    expect(run).not.toHaveBeenCalled();
  });
});

async function createChat(
  tenantDb: TenantDbService,
  ownerUserId: string,
  title: string,
): Promise<string> {
  const chat = await tenantDb.runAs(ownerUserId, (tx) =>
    new ChatsRepository(tx).create({ ownerUserId, title }),
  );

  return chat.id;
}

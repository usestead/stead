import { isSQLWrapper, type SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { type Db } from '../db/tenant-db.service';
import { ChatReadRepository } from './chat-read-repository';

const dialect = new PgDialect();

function asDbQuery<T extends object>(query: T): never {
  // SAFETY: the mock is a Promise, the thenable returned by execute in the tested repository calls.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return query as never;
}

function collectStatements(db: Db, results: Array<ReadonlyArray<unknown>>) {
  const statements: Array<SQL> = [];

  vi.spyOn(db, 'execute').mockImplementation((statement) => {
    if (isSQLWrapper(statement)) statements.push(statement.getSQL());

    return asDbQuery(Promise.resolve(results.shift() ?? []));
  });

  return statements;
}

describe('ChatReadRepository date queries', () => {
  it('scopes date listing count and page queries to the owner, identity, and eligible messages', async () => {
    const db = drizzle.mock();

    const statements = collectStatements(db, [
      [{ total: '2' }],
      [
        {
          chatId: 'chat-1',
          title: 'First',
          activityAt: new Date('2026-09-10T12:00:00Z'),
          messageCount: '3',
          workspaceRoot: '/repo',
          workspaceExecutorId: 'host',
          openingText: 'open',
          latestText: 'latest',
          runStatus: null,
          total: 0,
          firstSeq: '2',
          lastSeq: '8',
          inRangeCount: '3',
        },
      ],
    ]);

    const repo = new ChatReadRepository(db);

    const window = {
      after: new Date('2026-09-01T00:00:00Z'),
      before: new Date('2026-10-01T00:00:00Z'),
    };

    const result = await repo.listDateRows('owner-1', window, 4, 7);

    expect(statements).toHaveLength(2);

    const count = dialect.sqlToQuery(statements[0]);

    expect(count.sql).toContain('count(DISTINCT');

    expect(count.sql).toContain('c.owner_user_id = $1');

    expect(count.sql).toContain('c.spawned_by_chat_id IS NULL');

    expect(count.sql).toContain(
      "current_setting('app.current_user_id', true) = $2",
    );

    expect(count.sql).toContain('m.created_at >=');

    expect(count.sql).toContain('m.created_at <');

    expect(count.params).toContain('owner-1');

    expect(count.params).toContain(window.after.toISOString());

    expect(count.params).toContain(window.before.toISOString());
    const page = dialect.sqlToQuery(statements[1]);

    expect(page.sql).toContain('ORDER BY e.activity_at DESC, e.id');

    expect(page.params).toContain(7);

    expect(page.params).toContain(4);

    expect(result).toEqual({
      total: 2,
      rows: [
        {
          chatId: 'chat-1',
          locator: 'chat://chat-1',
          title: 'First',
          activityAt: '2026-09-10T12:00:00.000Z',
          messageCount: 3,
          workspace: 'machine://host/repo',
          openingExcerpt: 'open',
          latestExcerpt: 'latest',
          runStatus: 'idle',
          firstSeq: 2,
          lastSeq: 8,
          inRangeCount: 3,
        },
      ],
    });
  });

  it('maps absent count rows to zero and preserves empty listing results', async () => {
    const db = drizzle.mock();
    collectStatements(db, [[], []]);
    await expect(
      new ChatReadRepository(db).listDateRows('owner', {}, 0, 20),
    ).resolves.toEqual({ rows: [], total: 0 });
  });

  it('builds a date-window index with optional sequence and timestamp bounds and maps rows to ascending order', async () => {
    const db = drizzle.mock();

    const statements = collectStatements(db, [
      [
        {
          seq: '9',
          role: 'assistant',
          parts: [{ type: 'text', text: 'later' }],
          createdAt: '2026-09-02T00:00:00Z',
        },
        {
          seq: 4,
          role: 'user',
          parts: [{ type: 'text', text: 'first' }],
          createdAt: new Date('2026-09-01T00:00:00Z'),
        },
      ],
    ]);

    const repo = new ChatReadRepository(db);
    const after = new Date('2026-09-01T00:00:00Z');
    const before = new Date('2026-09-03T00:00:00Z');

    const rows = await repo.listEligibleIndexInDateWindow('chat-id', 'owner', {
      start: 4,
      end: 9,
      after,
      before,
      limit: 10,
    });

    const query = dialect.sqlToQuery(statements[0]);

    expect(query.sql).toContain('c.id = $1::uuid');

    expect(query.sql).toContain('c.owner_user_id = $2');

    expect(query.sql).toContain(
      "current_setting('app.current_user_id', true) = $3",
    );

    expect(query.sql).toContain('m.seq >=');

    expect(query.sql).toContain('m.seq <=');

    expect(query.sql).toContain('m.created_at >=');

    expect(query.sql).toContain('m.created_at <');

    expect(query.sql).toContain('ORDER BY m.seq ASC');

    expect(query.params).toContain(after.toISOString());

    expect(query.params).toContain(before.toISOString());

    expect(query.params).toContain(10);

    expect(rows).toEqual([
      {
        seq: 9,
        role: 'assistant',
        parts: [{ type: 'text', text: 'later' }],
        createdAt: new Date('2026-09-02T00:00:00Z'),
      },
      {
        seq: 4,
        role: 'user',
        parts: [{ type: 'text', text: 'first' }],
        createdAt: new Date('2026-09-01T00:00:00Z'),
      },
    ]);
  });

  it('omits absent date and sequence predicates from an open-ended date index', async () => {
    const db = drizzle.mock();
    const statements = collectStatements(db, [[]]);
    await new ChatReadRepository(db).listEligibleIndexInDateWindow(
      'chat-id',
      'owner',
      { limit: 3 },
    );

    const query = dialect.sqlToQuery(statements[0]);
    expect(query.sql).not.toContain('m.seq >=');
    expect(query.sql).not.toContain('m.seq <=');
    expect(query.sql).not.toContain('m.created_at >=');
    expect(query.sql).not.toContain('m.created_at <');
    expect(query.sql).toContain('LIMIT');
  });
});

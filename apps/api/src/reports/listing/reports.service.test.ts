import { drizzle } from 'drizzle-orm/postgres-js';

import { type Db, TenantDbService } from '../../db/tenant-db.service';
import { ReportsService } from './reports.service';

type Rows = Array<ReadonlyArray<unknown>>;

/**
 * The service's own queries over a scripted postgres.js client: each read
 * answers the next rows, as positional values.
 */
function scriptedService(answers: Array<Rows>) {
  const db = drizzle.mock();
  const statements: Array<{ sql: string; params: ReadonlyArray<unknown> }> = [];

  Object.assign(db.$client, {
    unsafe(sql: string, params: ReadonlyArray<unknown>) {
      statements.push({ sql, params });

      const rows = Promise.resolve(
        sql.includes('set_config') ? [] : (answers.shift() ?? []),
      );

      return Object.assign(rows, { values: () => rows });
    },
  });

  const tenantDb = new TenantDbService({
    transaction: async <T>(work: (tx: Db) => Promise<T>) => work(db),
  });

  return { service: new ReportsService(tenantDb), statements };
}

const ownRow = (id: string) => [
  id,
  'tool',
  'read refused a valid path',
  'system:test:model',
  '1.2.3',
  new Date('2026-12-24T00:00:00.000Z'),
  'chat-1',
  'Reported Chat',
  4,
];

describe('ReportsService', () => {
  it.each([
    ['the last page when no row is left', ['c', 'b'], null],
    ['a cursor when one more row exists', ['c', 'b', 'a'], 'b'],
  ])('gives %s', async (_, ids, nextCursor) => {
    const { service, statements } = scriptedService([
      ids.map(ownRow),
      [['tool', '3']],
    ]);

    const page = await service.listOwned('owner', { limit: 2 });

    expect(page.items.map(({ id }) => id)).toEqual(['c', 'b']);
    expect(page.nextCursor).toBe(nextCursor);
    expect(page.counts).toEqual([{ type: 'tool', count: 3 }]);
    // One row more than the page, to learn whether another page exists.
    expect(statements[1]?.params).toEqual(['owner', 3]);
  });

  it.each([
    ['true for a deleted report', [['a']], true],
    ['false when no row matched', [], false],
  ])('gives %s', async (_, rows, deleted) => {
    const { service } = scriptedService([rows]);

    expect(await service.deleteOwned('owner', 'a')).toBe(deleted);
  });
});

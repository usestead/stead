import { getTableConfig } from 'drizzle-orm/pg-core';

import { quietHours } from './index';

describe('quiet_hours schema', () => {
  it('stores one owner-scoped window per user with RLS enabled', () => {
    const config = getTableConfig(quietHours);

    const columns = Object.fromEntries(
      config.columns.map((column) => [column.name, column]),
    );

    expect(config.enableRLS).toBe(true);
    expect(columns).toMatchObject({
      user_id: { notNull: true, primary: true },
      start_minute: { notNull: true },
      end_minute: { notNull: true },
      created_at: { notNull: true },
      updated_at: { notNull: true },
    });
  });

  it('exposes owner-only policies with no public-read branch', () => {
    const config = getTableConfig(quietHours);

    expect(
      config.policies.map(({ name, for: operation }) => [name, operation]),
    ).toEqual([
      ['quiet_hours_owner_select', 'select'],
      ['quiet_hours_owner_insert', 'insert'],
      ['quiet_hours_owner_update', 'update'],
      ['quiet_hours_owner_delete', 'delete'],
    ]);

    for (const policy of config.policies) {
      const clauses = [policy.using, policy.withCheck].flatMap((clause) =>
        clause === undefined ? [] : [JSON.stringify(clause)],
      );

      expect(clauses.length).toBeGreaterThan(0);

      for (const clause of clauses) {
        expect(clause).toContain('app.current_user_id');
      }
    }
  });

  it('declares the three shape checks', () => {
    expect(
      getTableConfig(quietHours)
        .checks.map((check) => check.name)
        .toSorted(),
    ).toEqual([
      'quiet_hours_bounds_differ_check',
      'quiet_hours_end_minute_check',
      'quiet_hours_start_minute_check',
    ]);
  });

  it('cascades the window away with its user', () => {
    const [foreignKey] = getTableConfig(quietHours).foreignKeys;

    expect(foreignKey?.onDelete).toBe('cascade');
  });
});

import { UnauthorizedException } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/postgres-js';

import * as schema from '../../db/schema';
import { type Session } from '../../db/schema';
import { isString } from '@workspace/runtime-safety';
import {
  type SessionRevocation,
  SessionsRepository,
} from './sessions.repository';

type LoggedQuery = { sql: string; params: Array<unknown> };

type QueryCall = { method: string; args: Array<unknown> };

/** The columns this repository writes through `.set()`, recorded verbatim. */
type SessionUpdate = Partial<typeof schema.sessions.$inferInsert>;

const NOW = new Date('2026-09-02T12:00:00.000Z');
const IDLE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const TOUCH_DEBOUNCE_MS = 60_000;

const session: Session = {
  id: '0b6f5499-dde4-43cf-89fe-037998a0fe64',
  tokenHash: 'token-hash',
  userId: 'owner-1',
  expires: new Date('2026-09-30T00:00:00.000Z'),
  createdAt: new Date('2026-09-01T00:00:00.000Z'),
  lastSeenAt: new Date('2026-09-02T11:59:30.000Z'),
  activityAt: null,
  activityIp: null,
  activityUserAgent: null,
  userAgent: 'agent',
  ip: '10.0.0.1',
  passwordCheck: null,
};

function makeLoggedDb(options: { stubSelectWith?: Array<unknown> } = {}) {
  const queries: Array<LoggedQuery> = [];

  const db = drizzle.mock({
    logger: {
      logQuery(sql, params) {
        queries.push({ sql, params });
      },
    },
  });

  if (options.stubSelectWith !== undefined) {
    // Stub only the read so the write is still built (and logged) by the real
    // query builder; drizzle.mock rejects on execute, never before logging.
    vi.spyOn(db, 'select').mockImplementation(() =>
      asDbQuery(queryResult(options.stubSelectWith ?? [], [])),
    );
  }

  return { repository: new SessionsRepository(db), queries };
}

/**
 * Drizzle's terminal builders carry private state no structural double can
 * satisfy, so a spy that replaces one hands its fluent Promise back through the
 * `never` bottom type.
 */
function asDbQuery(query: ReturnType<typeof queryResult>): never {
  // SAFETY: queryResult implements exactly the fluent methods this repository
  // calls, and every terminal is a real Promise.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return query as never;
}

/** A Promise fluent double covering the exact chains this repository uses. */
function queryResult(value: Array<unknown>, calls: Array<QueryCall>) {
  const terminal = Promise.resolve(value);
  const chain = () => terminal;

  return Object.assign(terminal, {
    from: chain,
    where: chain,
    orderBy: chain,
    limit: chain,
    values: chain,
    set: (setValue: SessionUpdate) => {
      calls.push({ method: 'set', args: [setValue] });

      return terminal;
    },
    returning: () => {
      calls.push({ method: 'returning', args: [] });

      return terminal;
    },
  });
}

function makeStubDb(rows: {
  select?: Array<unknown>;
  update?: Array<unknown>;
}) {
  const db = drizzle.mock();
  const calls: Array<QueryCall> = [];

  const select = vi.spyOn(db, 'select').mockImplementation(() => {
    calls.push({ method: 'select', args: [] });

    return asDbQuery(queryResult(rows.select ?? [], calls));
  });

  const update = vi.spyOn(db, 'update').mockImplementation(() => {
    calls.push({ method: 'update', args: [] });

    return asDbQuery(queryResult(rows.update ?? [], calls));
  });

  return { repository: new SessionsRepository(db), calls, select, update };
}

/** The bound value of a timestamp parameter, which drizzle encodes as an ISO string. */
function boundTime(value: unknown): number {
  if (!isString(value)) {
    throw new TypeError(
      'expected a bound timestamp parameter, got a non-string',
    );
  }

  return new Date(value).getTime();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('SessionsRepository.findActiveAndTouch', () => {
  it('bounds the fast path by the debounce window, looking backwards from now', async () => {
    const { repository, queries } = makeLoggedDb();

    await repository
      .findActiveAndTouch('token-hash', {
        idleTtlMs: IDLE_TTL_MS,
        touchDebounceMs: TOUCH_DEBOUNCE_MS,
      })
      .catch(() => undefined);

    expect(queries[0].sql).toContain('"token_hash" = $');
    expect(queries[0].sql).toContain('"expires" > $');
    expect(queries[0].sql).toContain('"last_seen_at" > $');
    expect(boundTime(queries[0].params[1])).toBe(NOW.getTime());
    // now - debounce, in the past. `now + debounce` would make every session
    // look stale and force a write on every request.
    expect(boundTime(queries[0].params[2])).toBe(
      NOW.getTime() - TOUCH_DEBOUNCE_MS,
    );
  });

  it('returns the debounced session without writing anything', async () => {
    const { repository, calls, update } = makeStubDb({ select: [session] });

    await expect(
      repository.findActiveAndTouch('token-hash', {
        idleTtlMs: IDLE_TTL_MS,
        touchDebounceMs: TOUCH_DEBOUNCE_MS,
      }),
    ).resolves.toBe(session);

    expect(update).not.toHaveBeenCalled();
    expect(calls.map(({ method }) => method)).toStrictEqual(['select']);
  });

  it('touches last_seen_at and returns the updated row when the debounce has lapsed', async () => {
    const touchedRow = { ...session, lastSeenAt: NOW };

    const { repository, calls } = makeStubDb({
      select: [],
      update: [touchedRow],
    });

    await expect(
      repository.findActiveAndTouch('token-hash', {
        idleTtlMs: IDLE_TTL_MS,
        touchDebounceMs: TOUCH_DEBOUNCE_MS,
      }),
    ).resolves.toBe(touchedRow);

    const set = calls.find(({ method }) => method === 'set');
    expect(set?.args[0]).toStrictEqual({ lastSeenAt: NOW });
    expect(calls.some(({ method }) => method === 'returning')).toBe(true);
  });

  it('returns undefined when neither the fast path nor the touch matches', async () => {
    const { repository } = makeStubDb({ select: [], update: [] });

    await expect(
      repository.findActiveAndTouch('token-hash', {
        idleTtlMs: IDLE_TTL_MS,
        touchDebounceMs: TOUCH_DEBOUNCE_MS,
      }),
    ).resolves.toBeUndefined();
  });

  it('re-checks idle validity inside the touching UPDATE, bounded backwards', async () => {
    const { repository, queries } = makeLoggedDb({ stubSelectWith: [] });

    await repository
      .findActiveAndTouch('token-hash', {
        idleTtlMs: IDLE_TTL_MS,
        touchDebounceMs: TOUCH_DEBOUNCE_MS,
      })
      .catch(() => undefined);

    const update = queries.find(({ sql }) => sql.startsWith('update'));
    expect(update?.sql).toContain('"last_seen_at" = $');
    expect(update?.sql).toContain('returning');
    expect(boundTime(update?.params[0])).toBe(NOW.getTime());
    expect(boundTime(update?.params[3])).toBe(NOW.getTime() - IDLE_TTL_MS);
  });
});

describe('SessionsRepository read and delete queries', () => {
  it('deletes a stale session by expiry OR idleness, both looking backwards', async () => {
    const { repository, queries } = makeLoggedDb();

    await repository
      .deleteStaleByTokenHash('token-hash', IDLE_TTL_MS)
      .catch(() => undefined);

    expect(queries[0].sql).toContain('"expires" <= $');
    expect(queries[0].sql).toContain('"last_seen_at" <= $');
    expect(boundTime(queries[0].params[1])).toBe(NOW.getTime());
    expect(boundTime(queries[0].params[2])).toBe(NOW.getTime() - IDLE_TTL_MS);
  });

  it('lists only sessions that would still authenticate, newest first', async () => {
    const { repository, queries } = makeLoggedDb();

    await repository.listForUser('owner-1', IDLE_TTL_MS).catch(() => undefined);

    expect(queries[0].sql).toContain('order by "sessions"."created_at" desc');
    expect(boundTime(queries[0].params[2])).toBe(NOW.getTime() - IDLE_TTL_MS);
  });

  it('applies the same validity filter when reading one owned session', async () => {
    const { repository, queries } = makeLoggedDb();

    await repository
      .findByIdForUser('owner-1', session.id, IDLE_TTL_MS)
      .catch(() => undefined);

    expect(queries[0].params[0]).toBe('owner-1');
    expect(queries[0].params[1]).toBe(session.id);
    expect(boundTime(queries[0].params[3])).toBe(NOW.getTime() - IDLE_TTL_MS);
  });

  it('purges by expiry OR idleness across users, looking backwards from now', async () => {
    const { repository, queries } = makeLoggedDb();

    await repository.deleteExpired(IDLE_TTL_MS).catch(() => undefined);

    expect(queries[0].sql).toContain('"expires" <= $');
    expect(queries[0].sql).toContain('"last_seen_at" <= $');
    expect(boundTime(queries[0].params[0])).toBe(NOW.getTime());
    expect(boundTime(queries[0].params[1])).toBe(NOW.getTime() - IDLE_TTL_MS);
  });

  it('counts the rows the delete actually returned', async () => {
    const db = drizzle.mock();
    const calls: Array<QueryCall> = [];
    vi.spyOn(db, 'delete').mockImplementation(() =>
      asDbQuery(queryResult([{ id: 'a' }, { id: 'b' }], calls)),
    );

    await expect(
      new SessionsRepository(db).deleteExpired(IDLE_TTL_MS),
    ).resolves.toBe(2);
  });
});

describe('SessionsRepository.recordActivity', () => {
  it('stays read-only while the sample is less than 60 seconds old', async () => {
    const { repository, queries } = makeLoggedDb();
    await repository.recordActivity(
      { ...session, activityAt: new Date(NOW.getTime() - 59_999) },
      {},
    );
    expect(queries).toHaveLength(0);
  });

  it('claims a sample at the 60-second boundary with one conditional update', async () => {
    const { repository, queries } = makeLoggedDb();
    const cutoff = new Date(NOW.getTime() - 60_000);

    await repository
      .recordActivity(
        { ...session, activityAt: cutoff },
        { ip: '198.51.100.1' },
      )
      .catch(() => undefined);

    expect(queries).toHaveLength(1);
    expect(queries[0].sql).toContain('"sessions"."activity_at" is null');
    expect(queries[0].sql).toContain('or ("sessions"."activity_at" <= $');
    expect(queries[0].sql).toContain('"sessions"."token_hash" = $');
    expect(queries[0].sql).toContain('"sessions"."expires" > $');
    expect(queries[0].sql).toContain('"sessions"."last_seen_at" > $');
    expect(queries[0].params).toEqual([
      NOW.toISOString(),
      '198.51.100.1',
      null,
      'token-hash',
      NOW.toISOString(),
      new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      cutoff.toISOString(),
    ]);
  });
});

/** Run Drizzle's transaction and query builders against scripted driver results. */
function makeAccountRepository(
  ...results: Array<Array<Array<string | null>> | Error>
) {
  const queries: Array<LoggedQuery> = [];

  const connection = {
    unsafe: () => {
      const result = results.shift();

      if (result === undefined) {
        throw new Error('Unexpected database query');
      }

      const rows =
        result instanceof Error
          ? Promise.reject(result)
          : Promise.resolve(result);

      return Object.assign(rows, { values: () => rows });
    },
  };

  const client = {
    options: { parsers: {}, serializers: {} },
    async begin<T>(
      operation: (tx: typeof connection) => Promise<T>,
    ): Promise<T> {
      return operation(connection);
    },
  };

  const db = drizzle({
    // SAFETY: Drizzle initializes the codecs on options and executes all of
    // these queries through begin and the scoped connection's unsafe method.
    // eslint-disable-next-line typescript/no-unsafe-type-assertion
    client: client as never,
    logger: {
      logQuery(sql, params) {
        queries.push({ sql, params });
      },
    },
  });

  return { repository: new SessionsRepository(db), queries };
}

const caller = {
  userId: session.userId,
  sessionId: session.id,
  tokenHash: session.tokenHash,
};

const verifiedHash = 'verified-password-hash';

const passwordChange = {
  verifiedHash,
  passwordHash: 'new-password-hash',
  tokenHash: 'new-session-token-hash',
};

const newSession = {
  userId: session.userId,
  tokenHash: session.tokenHash,
  expires: session.expires,
  userAgent: session.userAgent,
  ip: session.ip,
};

function sessionRow(tokenHash: string) {
  return [
    session.id,
    tokenHash,
    session.userId,
    session.expires.toISOString(),
    session.createdAt.toISOString(),
    session.lastSeenAt.toISOString(),
    null,
    null,
    null,
    session.userAgent,
    session.ip,
    null,
  ];
}

const accountLock = {
  sql: 'select "password" from "users" where "users"."id" = $1 for update',
  params: [session.userId],
};

describe('SessionsRepository credential mutations', () => {
  it('creates a session only after locking and verifying the account', async () => {
    const { repository, queries } = makeAccountRepository(
      [[verifiedHash]],
      [sessionRow(session.tokenHash)],
    );

    await expect(
      repository.createForPassword(newSession, verifiedHash),
    ).resolves.toEqual(session);
    expect(queries).toHaveLength(2);
    expect(queries[0]).toEqual(accountLock);
    expect(queries[1].sql).toMatch(/^insert into "sessions".* returning /);
  });

  it('rejects login if the locked password no longer matches', async () => {
    const { repository, queries } = makeAccountRepository([
      ['changed-password-hash'],
    ]);

    await expect(
      repository.createForPassword(newSession, verifiedHash),
    ).rejects.toThrow(new UnauthorizedException('Invalid credentials'));
    expect(queries).toEqual([accountLock]);
  });

  it('rejects login if the account no longer exists', async () => {
    const { repository, queries } = makeAccountRepository([]);

    await expect(
      repository.createForPassword(newSession, verifiedHash),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(queries).toEqual([accountLock]);
  });

  it("rotates the active session and deletes only the same account's other sessions", async () => {
    const { repository, queries } = makeAccountRepository(
      [[verifiedHash]],
      [],
      [sessionRow(passwordChange.tokenHash)],
      [],
    );

    await expect(
      repository.rotatePassword(caller, passwordChange),
    ).resolves.toEqual({
      ...session,
      tokenHash: passwordChange.tokenHash,
    });
    expect(queries).toHaveLength(4);
    expect(queries[0]).toEqual(accountLock);
    expect(queries[1]).toEqual({
      sql: 'update "users" set "password" = $1 where "users"."id" = $2',
      params: [passwordChange.passwordHash, caller.userId],
    });
    expect(queries[2].sql).toContain(
      'update "sessions" set "token_hash" = $1, "password_check" = $2 where ' +
        '(("sessions"."user_id" = $3) and ("sessions"."id" = $4) and ' +
        '("sessions"."token_hash" = $5) and ("sessions"."expires" > $6) and ' +
        '("sessions"."last_seen_at" > $7)) returning ',
    );
    expect(queries[2].params).toEqual([
      passwordChange.tokenHash,
      null,
      caller.userId,
      caller.sessionId,
      caller.tokenHash,
      NOW.toISOString(),
      '2026-08-26T12:00:00.000Z',
    ]);
    expect(queries[3]).toEqual({
      sql: 'delete from "sessions" where (("sessions"."user_id" = $1) and ("sessions"."id" <> $2))',
      params: [caller.userId, caller.sessionId],
    });
  });

  it('rejects rotation before writing if the locked password changed', async () => {
    const { repository, queries } = makeAccountRepository([
      ['changed-password-hash'],
    ]);

    await expect(
      repository.rotatePassword(caller, passwordChange),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(queries).toEqual([accountLock]);
  });

  it('rejects the transaction when no active session matches the rotation', async () => {
    const { repository, queries } = makeAccountRepository(
      [[verifiedHash]],
      [],
      [],
    );

    await expect(
      repository.rotatePassword(caller, passwordChange),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(queries).toHaveLength(3);
    expect(queries[2].sql).toMatch(/^update "sessions" /);
  });

  it('exposes only the SQLSTATE when an account transaction fails', async () => {
    const driverError = Object.assign(new Error('private database detail'), {
      code: '40001',
    });

    const { repository } = makeAccountRepository(driverError);

    await expect(
      repository.createForPassword(newSession, verifiedHash),
    ).rejects.toMatchObject({
      message: 'Account session transaction failed',
      cause: '40001',
    });
  });
});

describe('SessionsRepository.revoke', () => {
  const otherSessionId = 'c0dabaaf-c00a-4464-b312-7104f59855f9';

  const targets = [
    {
      target: { kind: 'current' },
      predicate: '(("sessions"."user_id" = $1) and ("sessions"."id" = $2))',
      params: [caller.userId, caller.sessionId],
    },
    {
      target: { kind: 'single', sessionId: otherSessionId },
      predicate:
        '(("sessions"."user_id" = $1) and ((("sessions"."id" = $2) and ("sessions"."id" <> $3))))',
      params: [caller.userId, otherSessionId, caller.sessionId],
    },
    {
      target: { kind: 'others' },
      predicate: '(("sessions"."user_id" = $1) and ("sessions"."id" <> $2))',
      params: [caller.userId, caller.sessionId],
    },
    {
      target: { kind: 'all' },
      predicate: '"sessions"."user_id" = $1',
      params: [caller.userId],
    },
  ] satisfies Array<{
    target: SessionRevocation;
    predicate: string;
    params: Array<string>;
  }>;

  it.each(targets)(
    'counts owned rows deleted for $target.kind',
    async ({ target, predicate, params }) => {
      const revokedId =
        target.kind === 'current' ? caller.sessionId : otherSessionId;

      const { repository, queries } = makeAccountRepository(
        [[verifiedHash]],
        [[caller.sessionId]],
        [[revokedId]],
      );

      await expect(repository.revoke(caller, target)).resolves.toBe(1);
      expect(queries).toHaveLength(3);
      expect(queries[0]).toEqual(accountLock);
      expect(queries[1].sql).toMatch(
        /^select "id" from "sessions" .* for update$/,
      );
      expect(queries[1].params.slice(0, 3)).toEqual([
        caller.userId,
        caller.sessionId,
        caller.tokenHash,
      ]);
      expect(queries[2]).toEqual({
        sql: 'delete from "sessions" where ' + predicate + ' returning "id"',
        params,
      });
    },
  );

  it('rejects revocation before deleting when the caller fails the active-session check', async () => {
    const { repository, queries } = makeAccountRepository([[verifiedHash]], []);

    await expect(
      repository.revoke(caller, { kind: 'all' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(queries).toHaveLength(2);
    expect(queries[1].sql).toMatch(
      /^select "id" from "sessions" .* for update$/,
    );
  });
});

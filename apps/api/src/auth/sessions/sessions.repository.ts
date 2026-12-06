import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, desc, eq, gt, isNull, lte, ne, or } from 'drizzle-orm';
import { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { pgErrorCode } from '../../db/pg-error';
import {
  type PasswordRuleFailure,
  type Session,
  sessions,
  users,
} from '../../db/schema';
import {
  SESSION_ACTIVITY_INTERVAL_MS,
  SESSION_IDLE_TTL_MS,
} from '../constants';
import type { SessionMetadata } from './session-metadata';

export type SessionRecord = Session;

type CreateSessionInput = {
  userId: string;
  tokenHash: string;
  expires: Date;
  userAgent?: string | null;
  ip?: string | null;
  passwordCheck?: PasswordRuleFailure | null;
};

type SessionIdentity = Pick<Session, 'userId' | 'tokenHash'> & {
  sessionId: string;
};

export type SessionRevocation =
  | { kind: 'current' | 'others' | 'all' }
  | { kind: 'single'; sessionId: string };

type SessionTransaction = Parameters<
  Parameters<PostgresJsDatabase['transaction']>[0]
>[0];

@Injectable()
export class SessionsRepository {
  constructor(
    @Inject('DB_DEV')
    private readonly db: PostgresJsDatabase,
  ) {}

  createForPassword(
    input: CreateSessionInput,
    verifiedHash: string,
  ): Promise<SessionRecord> {
    return this.withAccountLock(input.userId, async (tx, password) => {
      if (password !== verifiedHash) {
        throw new UnauthorizedException('Invalid credentials');
      }

      const [created] = await tx.insert(sessions).values(input).returning();

      return created;
    });
  }

  rotatePassword(
    caller: SessionIdentity,
    change: { verifiedHash: string; passwordHash: string; tokenHash: string },
  ): Promise<SessionRecord> {
    return this.withAccountLock(caller.userId, async (tx, password) => {
      if (password !== change.verifiedHash) {
        throw new UnauthorizedException();
      }

      await tx
        .update(users)
        .set({ password: change.passwordHash })
        .where(eq(users.id, caller.userId));

      const rotated = await tx
        .update(sessions)
        .set({ tokenHash: change.tokenHash, passwordCheck: null })
        .where(activeCaller(caller))
        .returning();

      if (rotated.length !== 1) {
        throw new UnauthorizedException();
      }

      await tx
        .delete(sessions)
        .where(
          and(
            eq(sessions.userId, caller.userId),
            ne(sessions.id, caller.sessionId),
          ),
        );

      return rotated[0];
    });
  }

  revoke(caller: SessionIdentity, target: SessionRevocation): Promise<number> {
    return this.withAccountLock(caller.userId, async (tx) => {
      const [active] = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(activeCaller(caller))
        .for('update');

      if (!active) {
        throw new UnauthorizedException();
      }

      const deleted = await tx
        .delete(sessions)
        .where(
          and(
            eq(sessions.userId, caller.userId),
            revocationFilter(caller, target),
          ),
        )
        .returning({ id: sessions.id });

      return deleted.length;
    });
  }

  private async withAccountLock<T>(
    userId: string,
    operation: (tx: SessionTransaction, password: string | null) => Promise<T>,
  ): Promise<T> {
    let sqlState: string | undefined;

    try {
      return await this.db.transaction(async (tx) => {
        // Acquire the account lock before any session lock in every credential mutation.
        const [account] = await tx
          .select({ password: users.password })
          .from(users)
          .where(eq(users.id, userId))
          .for('update');

        if (!account) {
          throw new UnauthorizedException();
        }

        return operation(tx, account.password);
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }

      sqlState = pgErrorCode(error);
    }

    // Drizzle errors and their causes can disclose authentication data.
    throw new Error('Account session transaction failed', { cause: sqlState });
  }

  async recordActivity(
    session: SessionRecord,
    metadata: SessionMetadata,
  ): Promise<void> {
    const now = new Date();
    const cutoff = new Date(now.getTime() - SESSION_ACTIVITY_INTERVAL_MS);

    if (session.activityAt !== null && session.activityAt > cutoff) {
      return;
    }

    await this.db
      .update(sessions)
      .set({
        activityAt: now,
        activityIp: metadata.ip ?? null,
        activityUserAgent: metadata.userAgent ?? null,
      })
      .where(
        and(
          eq(sessions.tokenHash, session.tokenHash),
          gt(sessions.expires, now),
          gt(
            sessions.lastSeenAt,
            new Date(now.getTime() - SESSION_IDLE_TTL_MS),
          ),
          or(isNull(sessions.activityAt), lte(sessions.activityAt, cutoff)),
        ),
      );
  }

  /**
   * Atomic validate-and-touch (#68). Two tiers:
   *
   * 1. Read-only fast path: a session touched within the debounce window is
   *    returned without any write — the per-request last_seen_at UPDATE is off
   *    the hot path.
   * 2. Single atomic UPDATE … RETURNING: validity (not expired, not idle) is
   *    re-checked inside the same statement that stamps last_seen_at, closing
   *    the SELECT→check→UPDATE TOCTOU window of the previous implementation.
   *
   * Returns undefined for missing, expired, or idle sessions.
   */
  async findActiveAndTouch(
    tokenHash: string,
    options: { idleTtlMs: number; touchDebounceMs: number },
  ): Promise<SessionRecord | undefined> {
    const now = Date.now();

    const fresh = await this.db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          gt(sessions.expires, new Date(now)),
          gt(sessions.lastSeenAt, new Date(now - options.touchDebounceMs)),
        ),
      )
      .limit(1);

    if (fresh[0]) {
      return fresh[0];
    }

    const [touched] = await this.db
      .update(sessions)
      .set({ lastSeenAt: new Date(now) })
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          gt(sessions.expires, new Date(now)),
          gt(sessions.lastSeenAt, new Date(now - options.idleTtlMs)),
        ),
      )
      .returning();

    return touched;
  }

  /** Housekeeping: drop a session that is expired or idle. Best-effort. */
  async deleteStaleByTokenHash(
    tokenHash: string,
    idleTtlMs: number,
  ): Promise<void> {
    const now = Date.now();
    await this.db
      .delete(sessions)
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          or(
            lte(sessions.expires, new Date(now)),
            lte(sessions.lastSeenAt, new Date(now - idleTtlMs)),
          ),
        ),
      );
  }

  /**
   * Active sessions only — expired AND idle-dead rows are excluded, matching
   * findActiveAndTouch's validity semantics exactly: a session this list
   * shows is a session that would authenticate.
   */
  async listForUser(
    userId: string,
    idleTtlMs: number,
  ): Promise<Array<SessionRecord>> {
    const now = Date.now();

    return this.db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          gt(sessions.expires, new Date(now)),
          gt(sessions.lastSeenAt, new Date(now - idleTtlMs)),
        ),
      )
      .orderBy(desc(sessions.createdAt));
  }

  /**
   * One owned session by id — replaces list-then-find on the current-session
   * path. Same validity filter as listForUser: an expired-but-not-yet-purged
   * row must never surface as a live session.
   */
  async findByIdForUser(
    userId: string,
    sessionId: string,
    idleTtlMs: number,
  ): Promise<SessionRecord | undefined> {
    const now = Date.now();

    const rows = await this.db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          eq(sessions.id, sessionId),
          gt(sessions.expires, new Date(now)),
          gt(sessions.lastSeenAt, new Date(now - idleTtlMs)),
        ),
      )
      .limit(1);

    return rows[0];
  }

  /**
   * Periodic housekeeping (#68): purge sessions that are expired or idle.
   * Cross-user by design — the sessions table carries no RLS (it is consulted
   * pre-authentication); expiry is a global fact, not tenant data.
   */
  async deleteExpired(idleTtlMs: number): Promise<number> {
    const now = Date.now();

    const deleted = await this.db
      .delete(sessions)
      .where(
        or(
          lte(sessions.expires, new Date(now)),
          lte(sessions.lastSeenAt, new Date(now - idleTtlMs)),
        ),
      )
      .returning({ id: sessions.id });

    return deleted.length;
  }
}

function activeCaller(caller: SessionIdentity) {
  const now = Date.now();

  return and(
    eq(sessions.userId, caller.userId),
    eq(sessions.id, caller.sessionId),
    eq(sessions.tokenHash, caller.tokenHash),
    gt(sessions.expires, new Date(now)),
    gt(sessions.lastSeenAt, new Date(now - SESSION_IDLE_TTL_MS)),
  );
}

function revocationFilter(caller: SessionIdentity, target: SessionRevocation) {
  switch (target.kind) {
    case 'current':
      return eq(sessions.id, caller.sessionId);
    case 'single':
      return and(
        eq(sessions.id, target.sessionId),
        ne(sessions.id, caller.sessionId),
      );
    case 'others':
      return ne(sessions.id, caller.sessionId);
    case 'all':
      return undefined;
  }
}

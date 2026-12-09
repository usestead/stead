import { is, SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { describe, expect, it, vi } from 'vitest';

import type { Db } from '../../db/tenant-db.service';
import type { SearchAdapterCall, ToolContext } from '../../sdk';
import { CHAT_SEARCH_ADAPTER } from './chat-search-adapter';

/** A call whose owner database answers each statement with the next rows. */
function ownedCall(
  scope: string,
  responses: Array<ReadonlyArray<object>>,
  statements: Array<SQL>,
  admitted: Array<string>,
): SearchAdapterCall {
  const tx: Db = drizzle.mock();

  vi.spyOn(tx, 'execute').mockImplementation((query) => {
    if (is(query, SQL)) statements.push(query);

    return Promise.resolve(responses.shift() ?? []);
  });

  const base = call(scope);

  return {
    ...base,
    context: {
      ...base.context,
      ownerDb: {
        run: async <T>(fn: (db: Db) => Promise<T>): Promise<T> => fn(tx),
      },
    },
    admission: {
      ...base.admission,
      admit: (locator: string) => {
        admitted.push(locator);

        return true;
      },
    },
  };
}

const CHAT_ID = '00000000-0000-4000-8000-000000000001';

function call(
  scope: string,
  options: { userId?: string; admitted?: boolean } = {},
): SearchAdapterCall {
  const context: ToolContext = {
    userId: options.userId ?? 'owner',
    chatId: 'current-chat',
    configuredCredentials: [],
    ownerDb: {
      run: () => Promise.reject(new Error('ownership should not be queried')),
    },
  };

  return {
    context,
    scope,
    index: 0,
    args: { patterns: ['needle'], literal: true, ignoreCase: false },
    budget: {
      files: null,
      entries: null,
      bytes: null,
      maxFileBytes: null,
      deadlineMs: 1000,
      limit: 20,
      pageUnits: 20_000,
      fixedReserve: 0,
    },
    deadlineAt: Date.now() + 1000,
    admission: {
      admit: () => options.admitted ?? true,
      allows: () => true,
      refused: 0,
      recordRefusals: () => {},
    },
  };
}

describe('Chat search adapter scopes', () => {
  it('declares Chat scope metadata and gives invalid scopes guidance', () => {
    expect(CHAT_SEARCH_ADAPTER).toMatchObject({
      scheme: 'chat',
      modes: ['literal', 'query'],
      filters: [{ name: 'date', placement: 'scope', costClass: 'indexed' }],
    });
    expect(CHAT_SEARCH_ADAPTER.refuse('chat://not-a-chat')).toMatchObject({
      message:
        'A Chat search scope must be chat://, chat://<id>, or use a :D date window.',
    });
  });

  it('accepts a bare Chat scheme and a valid UUID locator', () => {
    expect(CHAT_SEARCH_ADAPTER.refuse('chat://')).toBeUndefined();
    expect(CHAT_SEARCH_ADAPTER.refuse(`chat://${CHAT_ID}`)).toBeUndefined();
  });

  it('accepts date selectors but rejects malformed selectors and extra path segments', () => {
    expect(CHAT_SEARCH_ADAPTER.refuse('chat://:D2026-09-15')).toBeUndefined();

    for (const scope of [
      'chat://not-a-uuid',
      `chat://${CHAT_ID}/messages`,
      `chat://${CHAT_ID}:D2026-09,15`,
      `chat://${CHAT_ID}:XD2026-09-15`,
      `chat://${CHAT_ID}:M2026-09`,
      `chat://${CHAT_ID}:D`,
      'Chat://',
      'chat:/',
    ]) {
      expect(CHAT_SEARCH_ADAPTER.refuse(scope)).toMatchObject({
        status: 'error',
        type: 'invalid_path',
      });
    }
  });
  it('rejects a scope selector the adapter has not declared', () => {
    expect(
      CHAT_SEARCH_ADAPTER.refuse(`chat://${CHAT_ID}:lang:typescript`),
    ).toMatchObject({ status: 'error', type: 'invalid_path' });
  });

  it('requires exact UUID structure while allowing hexadecimal case', () => {
    const upper = 'ABCDEFAB-CDEF-ABCD-EFAB-CDEFABCDEFAB';
    expect(CHAT_SEARCH_ADAPTER.refuse(`chat://${upper}`)).toBeUndefined();

    for (const id of [
      `${CHAT_ID}suffix`,
      `x${CHAT_ID}`,
      '0000000-0000-4000-8000-000000000001',
      '00000000-g000-4000-8000-000000000001',
      '00000000-0000-4000-8000-00000000000g',
    ]) {
      expect(CHAT_SEARCH_ADAPTER.refuse(`chat://${id}`)).toMatchObject({
        type: 'invalid_path',
      });
    }
  });

  it('projects bare and dated locators without changing the submitted scope', () => {
    expect(CHAT_SEARCH_ADAPTER.project('chat://')).toEqual({
      submitted: 'chat://',
      prefix: 'chat://',
    });
    expect(
      CHAT_SEARCH_ADAPTER.project(`chat://${CHAT_ID}:D2026-09-15`),
    ).toEqual({
      submitted: `chat://${CHAT_ID}:D2026-09-15`,
      prefix: `chat://${CHAT_ID}`,
    });
    expect(CHAT_SEARCH_ADAPTER.project('chat://not-a-chat')).toEqual({
      submitted: 'chat://not-a-chat',
      prefix: 'chat://',
    });
  });

  it('returns not-found for invalid scopes and blank owners before touching the database', async () => {
    expect(
      await CHAT_SEARCH_ADAPTER.produce(
        'literal',
        call(`chat://${CHAT_ID}/bad`),
      ),
    ).toEqual({ outcome: 'unavailable', reason: 'not_found', passages: [] });
    expect(
      await CHAT_SEARCH_ADAPTER.produce(
        'literal',
        call('chat://', { userId: '   ' }),
      ),
    ).toEqual({ outcome: 'unavailable', reason: 'not_found', passages: [] });
  });

  it('requires admission before checking ownership', async () => {
    const request = call(`chat://${CHAT_ID}`, { admitted: false });
    const run = vi.spyOn(request.context.ownerDb, 'run');
    expect(await CHAT_SEARCH_ADAPTER.produce('literal', request)).toEqual({
      outcome: 'unavailable',
      reason: 'not_found',
      passages: [],
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a named Chat that the owner does not own after checking ownership', async () => {
    const statements: Array<SQL> = [];
    const admitted: Array<string> = [];

    const result = await CHAT_SEARCH_ADAPTER.produce(
      'literal',
      ownedCall(`chat://${CHAT_ID}`, [[]], statements, admitted),
    );

    expect(result).toEqual({
      outcome: 'unavailable',
      reason: 'not_found',
      passages: [],
    });
    expect(admitted).toEqual([`chat://${CHAT_ID}`]);
    expect(statements).toHaveLength(1);

    const ownership = new PgDialect().sqlToQuery(statements[0]);

    expect(ownership.sql).toContain('c.owner_user_id =');
    expect(ownership.params).toEqual([CHAT_ID, 'owner', 'owner']);
  });

  it('searches a named Chat the owner owns', async () => {
    const statements: Array<SQL> = [];

    const result = await CHAT_SEARCH_ADAPTER.produce(
      'literal',
      ownedCall(`chat://${CHAT_ID}`, [[{ id: CHAT_ID }]], statements, []),
    );

    expect(result.outcome).not.toBe('unavailable');
    expect(statements.length).toBeGreaterThan(1);
  });

  it('names the date error for an invalid date window', () => {
    const refusal = CHAT_SEARCH_ADAPTER.refuse(`chat://${CHAT_ID}:D2026-13`);

    expect(refusal).toMatchObject({ status: 'error', type: 'invalid_path' });
    expect(refusal?.message).not.toBe(
      'A Chat search scope must be chat://, chat://<id>, or use a :D date window.',
    );
  });
});

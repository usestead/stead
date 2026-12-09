import { parseChatLocator } from '../chat-locator';
import { sql } from 'drizzle-orm';

import type {
  SearchAdapter,
  SearchAdapterCall,
  SearchProducerResult,
  ToolContext,
} from '../../sdk';
import { parseChatDateWindow } from '../date-window';
import {
  literalChats,
  queryChats,
  type ChatSearchScope,
} from './chat-search-adapter-producers';

const CHAT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function scopeParts(scope: string): ChatSearchScope | undefined {
  if (!scope.startsWith('chat://')) return undefined;

  const rest = scope.slice('chat://'.length);

  if (rest.includes('/')) return undefined;

  const separator = rest.indexOf(':');
  const id = separator < 0 ? rest : rest.slice(0, separator);
  const selector = separator < 0 ? undefined : rest.slice(separator + 1);

  if (id !== '' && !CHAT_ID.test(id)) return undefined;

  if (
    selector !== undefined &&
    (!/^D/iu.test(selector) || selector.includes(','))
  )
    return undefined;

  return {
    ...(id !== '' && { chatId: id }),
    ...(selector !== undefined && { selector }),
    ...(selector !== undefined && {
      timeRange: { ...parseChatDateWindow(selector), constraint: 'required' },
    }),
  };
}

function invalidPath(message: string) {
  return { status: 'error' as const, type: 'invalid_path' as const, message };
}

export const CHAT_SEARCH_ADAPTER = {
  scheme: 'chat',
  source: 'producer',
  modes: ['literal', 'query'],
  filters: [{ name: 'date', placement: 'scope', costClass: 'indexed' }],
  refuse(scope) {
    try {
      if (scopeParts(scope) !== undefined) return undefined;
    } catch (error) {
      return invalidPath(
        error instanceof Error ? error.message : 'Invalid Chat date selector.',
      );
    }

    return invalidPath(
      'A Chat search scope must be chat://, chat://<id>, or use a :D date window.',
    );
  },
  project(scope) {
    let locator = 'chat://';

    try {
      locator = parseChatLocator(scope).locator;
    } catch {
      const parsed = scopeParts(scope);

      if (parsed?.chatId) locator = `chat://${parsed.chatId}`;
    }

    return { submitted: scope, prefix: locator };
  },
  async produce(
    mode: 'literal' | 'query',
    call: SearchAdapterCall,
  ): Promise<SearchProducerResult> {
    const parsed = scopeParts(call.scope);

    if (parsed === undefined)
      return { outcome: 'unavailable', reason: 'not_found', passages: [] };

    if (!call.context.userId.trim())
      return { outcome: 'unavailable', reason: 'not_found', passages: [] };

    if (
      parsed.chatId &&
      (!call.admission.admit(`chat://${parsed.chatId}`) ||
        !(await chatIsOwned(parsed.chatId, call.context)))
    )
      return { outcome: 'unavailable', reason: 'not_found', passages: [] };

    if (mode === 'query') return queryChats(parsed, call);

    return literalChats(parsed, call);
  },
} satisfies SearchAdapter;

async function chatIsOwned(
  chatId: string,
  context: ToolContext,
): Promise<boolean> {
  return context.ownerDb.run(async (tx) => {
    const rows = await tx.execute<{ readonly id: string }>(sql`
      SELECT c.id
      FROM chats AS c
      WHERE c.id = ${chatId}
        AND c.owner_user_id = ${context.userId}
        AND current_setting('app.current_user_id', true) = ${context.userId}
      LIMIT 1
    `);

    return [...rows].length > 0;
  });
}

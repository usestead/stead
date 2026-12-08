import {
  type CompiledGrepPatterns,
  type GrepPassage,
} from '@workspace/native-file-tools';
import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../db/tenant-db.service';
import type { SearchAdapterCall } from '../../sdk';
import { hydrateCanonicalSearchCandidate } from '../../search/chat';
import type { TimeRange } from '../messages/chats-search-scope';
import {
  candidatePassages,
  MAX_PASSAGES_PER_CHAT,
} from './chat-search-adapter-literal-passages';

type LiteralCandidate = {
  readonly chat_id: string;
};

type ChatCorpusItem = {
  readonly locator: string;
  readonly kind: 'chat';
  readonly title?: string;
};

type PassageBatch = {
  passages: Array<GrepPassage>;
  bytesRead: number;
  reason?: 'byte_bound' | 'deadline';
};

type LiteralDocumentHydrationRequest = {
  tx: Db;
  call: SearchAdapterCall;
  candidate: LiteralCandidate;
  documentId: string;
  patterns: CompiledGrepPatterns;
  item: ChatCorpusItem;
  maxBytes: number;
  seenMessages: Set<number>;
  range: TimeRange | undefined;
};

export type CandidateDocument = {
  readonly id: string;
  readonly first_message_id: string;
  readonly last_message_id: string;
};

export type LiteralCandidateCollectionRequest = {
  tx: Db;
  scope: { readonly timeRange?: TimeRange };
  call: SearchAdapterCall;
  candidate: LiteralCandidate;
  patterns: CompiledGrepPatterns;
  maxBytes: number;
  item: ChatCorpusItem;
  documentIds: ReadonlyArray<CandidateDocument>;
};

export async function collectCandidatePassages({
  tx,
  scope,
  call,
  candidate,
  patterns,
  maxBytes,
  item,
  documentIds,
}: LiteralCandidateCollectionRequest): Promise<PassageBatch> {
  const seenDocuments = new Set<string>();
  const seenMessages = new Set<number>();
  const hydratedSingleMessages = new Set<string>();
  const state: PassageBatch = { passages: [], bytesRead: 0 };

  for (const document of documentIds) {
    if (Date.now() >= call.deadlineAt) {
      state.reason = 'deadline';
      break;
    }

    if (
      await collectOneCandidateDocument({
        document,
        tx,
        scope,
        call,
        candidate,
        patterns,
        maxBytes,
        item,
        state,
        seenDocuments,
        seenMessages,
        hydratedSingleMessages,
      })
    )
      break;
  }

  return state;
}

type CandidateDocumentCollectionRequest = {
  document: CandidateDocument;
  tx: Db;
  scope: { readonly timeRange?: TimeRange };
  call: SearchAdapterCall;
  candidate: LiteralCandidate;
  patterns: CompiledGrepPatterns;
  maxBytes: number;
  item: ChatCorpusItem;
  state: PassageBatch;
  seenDocuments: Set<string>;
  seenMessages: Set<number>;
  hydratedSingleMessages: Set<string>;
};

async function collectOneCandidateDocument({
  document,
  tx,
  scope,
  call,
  candidate,
  patterns,
  maxBytes,
  item,
  state,
  seenDocuments,
  seenMessages,
  hydratedSingleMessages,
}: CandidateDocumentCollectionRequest): Promise<boolean> {
  if (!rememberDocument(seenDocuments, document.id)) return false;

  if (!shouldHydrateSingleMessage(document, hydratedSingleMessages))
    return false;

  const result = await hydrateOneCandidateDocument({
    tx,
    call,
    candidate,
    documentId: document.id,
    patterns,
    item,
    maxBytes: maxBytes - state.bytesRead,
    seenMessages,
    range: scope.timeRange,
  });

  rememberSingleMessage(document, hydratedSingleMessages);

  if (!result) return false;

  state.bytesRead += result.bytesRead;

  if (appendCappedPassages(state, result.passages)) return true;

  if (result.reason === undefined) return false;

  state.reason = result.reason;

  return true;
}

export async function hydrateCandidateDocumentIds(
  tx: Db,
  call: SearchAdapterCall,
  candidate: LiteralCandidate,
  content: SQL,
): Promise<Array<CandidateDocument>> {
  const rows = await tx.execute<CandidateDocument>(sql`
    SELECT d.id, d.first_message_id, d.last_message_id
    FROM search_chat_documents AS d
    WHERE d.chat_id = ${candidate.chat_id}
      AND d.owner_user_id = ${call.context.userId}
      AND current_setting('app.current_user_id', true) = ${call.context.userId}
      AND ${content}
    ORDER BY d.chunk_ordinal ASC, d.id ASC
  `);

  return [...rows];
}

function shouldHydrateSingleMessage(
  document: CandidateDocument,
  hydratedSingleMessages: ReadonlySet<string>,
): boolean {
  return (
    document.first_message_id !== document.last_message_id ||
    !hydratedSingleMessages.has(document.first_message_id)
  );
}

function rememberSingleMessage(
  document: CandidateDocument,
  hydratedSingleMessages: Set<string>,
): void {
  if (document.first_message_id === document.last_message_id)
    hydratedSingleMessages.add(document.first_message_id);
}

function appendCappedPassages(
  state: PassageBatch,
  batch: ReadonlyArray<GrepPassage>,
): boolean {
  const room = MAX_PASSAGES_PER_CHAT - state.passages.length;

  state.passages.push(...batch.slice(0, room));

  if (batch.length <= room) return false;

  const last = state.passages.at(-1);

  if (last !== undefined)
    state.passages[state.passages.length - 1] = { ...last, truncated: true };

  return true;
}

function rememberDocument(seen: Set<string>, id: string): boolean {
  const isNew = !seen.has(id);
  seen.add(id);

  return isNew;
}

async function hydrateOneCandidateDocument({
  tx,
  call,
  candidate,
  documentId,
  patterns,
  item,
  maxBytes,
  seenMessages,
  range,
}: LiteralDocumentHydrationRequest): Promise<PassageBatch | null> {
  const document = await hydrateCanonicalSearchCandidate(
    tx,
    call.context.userId,
    { chatId: candidate.chat_id, bestDocumentId: documentId },
  );

  if (!document) return null;

  const unseenMessages = document.messages.filter((message) => {
    if (seenMessages.has(message.messageSeq)) return false;
    seenMessages.add(message.messageSeq);

    return true;
  });

  return candidatePassages({
    messages: unseenMessages,
    range,
    patterns,
    item,
    maxBytes,
    deadlineAt: call.deadlineAt,
  });
}

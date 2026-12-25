/**
 * The delivery rules that every kind of Chat-to-Chat message shares
 * (chat-messaging): the archive check, the owner-accepted mode, the admission,
 * and the charge to the write chain of the source Run.
 */

import { type NewChatMessageContent } from '../../chats/chat-message-deliveries.repository';
import { ChatsRepository } from '../../chats/chats-repository';
import { type Chat, type Run } from '../../db/schema';
import { type Db } from '../../db/tenant-db.service';
import { type InstanceConfigReader } from '../../instance-config/instance-config.service';
import { WriteChainsRepository } from '../write-chains-repository';
import { latestOwnerMode } from './message-run-mode';
import {
  type MessageDelivery,
  type MessageRunService,
} from './message-run.service';

export type ChatMessageRefusal =
  | { readonly reason: 'archived' | 'no_owner_message' | 'cannot_start' }
  | { readonly reason: 'limit_reached'; readonly limit: number };

/**
 * Stead does not send the message. The caller rolls back to the state before
 * the call, so a refusal leaves no item, no Run, and no charge.
 */
export class ChatMessageRefusedError extends Error {
  constructor(readonly refusal: ChatMessageRefusal) {
    super(refusal.reason);
  }
}

type ChatMessageToSend = {
  /** The recipient Chat, as its lock returned it. */
  readonly chat: Chat;
  /** The Run that sends, with the mode that the message has. */
  readonly source: Pick<
    Run,
    'id' | 'chatId' | 'permissionMode' | 'writeChainId'
  >;
  readonly content: NewChatMessageContent;
};

export async function sendChatMessage(
  tx: Db,
  services: {
    readonly messageRuns: Pick<MessageRunService, 'admit'>;
    readonly instanceConfig: InstanceConfigReader;
  },
  { chat, source, content }: ChatMessageToSend,
): Promise<MessageDelivery> {
  const { ownerUserId } = chat;

  if (chat.archivedAt !== null) return refuse({ reason: 'archived' });

  const accepted = await latestOwnerMode(tx, { chatId: chat.id, ownerUserId });

  if (accepted === undefined) return refuse({ reason: 'no_owner_message' });

  // Not locked: two opposite messages would each wait for the other's Chat.
  const sender = await new ChatsRepository(tx).findById(
    source.chatId,
    ownerUserId,
  );

  const { delivery } = await services.messageRuns.admit(tx, {
    chat,
    sender: { id: source.chatId, title: sender?.title ?? null },
    source: {
      id: source.id,
      permissionMode: source.permissionMode,
      writeChainId: source.writeChainId,
    },
    ...content,
  });

  if (delivery === undefined) return refuse({ reason: 'cannot_start' });

  const limit = services.instanceConfig.config.runs.maxWritesPerChain;

  const count = await new WriteChainsRepository(tx).charge(
    source.writeChainId,
    ownerUserId,
    limit,
  );

  // Only a limit refuses a charge.
  if (count === undefined && limit !== null)
    return refuse({ reason: 'limit_reached', limit });

  return delivery;
}

function refuse(refusal: ChatMessageRefusal): never {
  throw new ChatMessageRefusedError(refusal);
}

/**
 * What Stead sends back to the Chat that wrote first, when a Run of the turn of
 * that message ends (chat-messaging D5): a fallback relay or a failure notice,
 * a maximum of one time each. A write back is itself an answer and gets no
 * relay. A queue job calls it after the Run ended.
 */

import { Inject, Injectable } from '@nestjs/common';

import {
  ChatMessageDeliveriesRepository,
  type ChatMessageAnswer,
} from '../../chats/chat-message-deliveries.repository';
import { ChatsRepository } from '../../chats/chats-repository';
import {
  type ChatMessageDropReason,
  type DroppedChatMessage,
} from '../../chats/dropped-chat-message';
import { type Chat, type Run } from '../../db/schema';
import { TenantDbService, type Db } from '../../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import { type ChatMessageReplyJob } from '../../queue/generated/queue-protocol';
import { resolveEffectivePermissionMode } from '../execution/effective-permission-mode';
import { retryRunTransaction } from '../run-transaction';
import { RunEventsRepository, RunsRepository } from '../runs-repository';
import { finalReplyOf } from './final-reply';
import { MessageRunService } from './message-run.service';
import {
  ChatMessageRefusedError,
  sendChatMessage,
  type ChatMessageRefusal,
} from './send-chat-message';
import { turnWroteTo, writtenTurnOf, type WrittenTurn } from './written-turn';

const DROP_REASONS = {
  archived: 'chat_archived',
  no_owner_message: 'unavailable',
  cannot_start: 'unavailable',
  limit_reached: 'write_chain_limit',
} as const satisfies Record<
  ChatMessageRefusal['reason'],
  ChatMessageDropReason
>;

@Injectable()
export class ChatMessageReplyService {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: Pick<TenantDbService, 'runAs'>,
    @Inject(MessageRunService)
    private readonly messageRuns: Pick<MessageRunService, 'admit'>,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
  ) {}

  /** Send what the end of one Run owes. A repeated call sends nothing more. */
  async send({ runId, userId }: ChatMessageReplyJob): Promise<void> {
    await retryRunTransaction(() =>
      this.tenantDb.runAs(userId, async (tx) => {
        const run = await new RunsRepository(tx).findById(runId, userId);

        if (run) await this.answer(tx, run);
      }),
    );
  }

  /**
   * The locks are taken in the order recipient Chat, write chain, as a write
   * takes them. The ended Run is terminal, so nothing locks it, and its own
   * Chat is not locked: two Chats that answer each other would deadlock.
   */
  private async answer(tx: Db, run: Run): Promise<void> {
    const turn = await writtenTurnOf(tx, run);

    // The check constraint of a Chat-to-Chat message guarantees its sender.
    if (!turn || turn.message.senderRef === null) return;

    const { message } = turn;

    // A completed Run owes only a relay. The end of a failed one is news.
    if (message.writeBack && run.status === 'completed') return;

    const recipient = {
      chatId: turn.message.senderRef,
      ownerUserId: run.userId,
    };

    const chat = await new ChatsRepository(tx).lock(
      recipient.chatId,
      recipient.ownerUserId,
    );

    // Read after the wait for the lock, in which a follow-up Run can take the
    // reply over. A takeover after this read is as one after the relay went
    // out, which the one relay per written message allows. Chat B needs no lock.
    const content = await owedAnswer(tx, run, message.id);

    if (!content) return;

    // Read under the lock, so of two Runs of one turn only the first sends.
    if (await isSettled(tx, run, { turn, content, recipient })) return;

    // The delete of the recipient Chat also deleted what the turn wrote there.
    if (
      !chat &&
      content.kind === 'relay' &&
      (await turnWroteTo(tx, turn, recipient))
    )
      return;

    const reason = chat
      ? await this.trySend(tx, chat, run, content)
      : 'chat_not_found';

    if (reason === undefined) return;

    await new RunEventsRepository(tx).append(run.id, 'chat_message.dropped', {
      kind: content.kind,
      reason,
      recipientChatId: recipient.chatId,
      // A deleted Chat keeps the title that its message recorded.
      recipientTitle: chat ? chat.title : message.messageTitle,
    } satisfies DroppedChatMessage);
  }

  /**
   * Send under the rules of a written message, in a savepoint: a refusal takes
   * back the item, the Run it started, and the charge, and returns its reason.
   */
  private async trySend(
    tx: Db,
    chat: Chat,
    run: Run,
    content: ChatMessageAnswer,
  ): Promise<ChatMessageDropReason | undefined> {
    const { messageRuns, instanceConfig } = this;

    const permissionMode = resolveEffectivePermissionMode(
      run.permissionMode,
      instanceConfig.config.tools.permissionModes,
    );

    try {
      await tx.transaction((savepoint) =>
        sendChatMessage(
          savepoint,
          { messageRuns, instanceConfig },
          { chat, source: { ...run, permissionMode }, content },
        ),
      );

      return undefined;
    } catch (error) {
      if (error instanceof ChatMessageRefusedError)
        return DROP_REASONS[error.refusal.reason];

      throw error;
    }
  }
}

/** Whether the turn has its answer, or `run` recorded that it was dropped. */
async function isSettled(
  tx: Db,
  run: Run,
  {
    turn,
    content,
    recipient,
  }: {
    turn: WrittenTurn;
    content: ChatMessageAnswer;
    recipient: { chatId: string; ownerUserId: string };
  },
): Promise<boolean> {
  const answered = await new ChatMessageDeliveriesRepository(tx).hasAnswer(
    recipient,
    content,
    turn.runIds,
  );

  if (answered) return true;

  const dropped = await new RunEventsRepository(tx).findFirstByType(
    run.id,
    run.userId,
    'chat_message.dropped',
  );

  return dropped !== undefined;
}

/**
 * What the end of `run` owes for the written message `answersDeliveryId`. A Run
 * that the owner stopped owes nothing, whatever its status, because a relay or
 * a notice starts work in another Chat after that Stop.
 */
async function owedAnswer(
  tx: Db,
  run: Run,
  answersDeliveryId: string,
): Promise<ChatMessageAnswer | undefined> {
  const { status } = run;

  if (run.cancelRequestedAt !== null) return undefined;

  if (status === 'failed' || status === 'expired')
    return { kind: 'failure', answersDeliveryId, endedRunStatus: status };

  if (status !== 'completed') return undefined;

  const reply = await finalReplyOf(tx, run);

  return reply && { kind: 'relay', answersDeliveryId, ...reply };
}

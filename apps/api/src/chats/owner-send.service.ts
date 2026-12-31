import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import type { OwnerSurface } from '../db/schema';
import type { PermissionMode } from '../db/schema/permission-mode';
import type { Db } from '../db/tenant-db.service';
import { ModelConfigurationError } from '../models/models.service';
import { RunDispatchService } from '../runs/run-dispatch.service';
import { ChatLoopService } from './admission/chat-loop.service';
import { ChatsRepository } from './chats-repository';
import { isFollowUpRefusal } from './follow-up/follow-up-decisions';

type OwnerText = {
  readonly ownerUserId: string;
  /** A Chat that does not exist is created, as for any first message. */
  readonly chatId: string;
  readonly text: string;
  readonly permissionMode: PermissionMode;
  readonly surface: OwnerSurface;
};

/**
 * An owner send for a surface other than the HTTP routes. It runs in the
 * transaction of its caller and enqueues the Run there, so the caller's own
 * record of the message and the Run commit together.
 */
@Injectable()
export class OwnerSendService {
  constructor(
    @Inject(ChatLoopService)
    private readonly admission: Pick<
      ChatLoopService,
      'validateTurn' | 'admitUserMessageAndRun'
    >,
    @Inject(RunDispatchService)
    private readonly dispatch: Pick<RunDispatchService, 'enqueueInTransaction'>,
  ) {}

  /**
   * Send a text. It starts a Run, joins the live one at its next step, or
   * waits for its end. A refusal leaves no write of its own in `tx`.
   */
  async send(
    tx: Db,
    message: OwnerText,
  ): Promise<'sent' | 'waits' | 'refused'> {
    try {
      return await tx.transaction((savepoint) =>
        this.admit(savepoint, message),
      );
    } catch (error) {
      if (isFollowUpRefusal(error) || error instanceof ModelConfigurationError)
        return 'refused';

      throw error;
    }
  }

  private async admit(tx: Db, message: OwnerText): Promise<'sent' | 'waits'> {
    const { chatId, ownerUserId, surface } = message;

    const turn = await this.admission.validateTurn({
      userId: ownerUserId,
      permissionMode: message.permissionMode,
      message: {
        id: randomUUID(),
        parts: [{ type: 'text', text: message.text }],
      },
    });

    const admitted = await this.admission.admitUserMessageAndRun(tx, {
      ...turn,
      chatId,
      userId: ownerUserId,
      delivery: 'steer',
      surface,
      targetRunId: randomUUID(),
      takeCreationLock: true,
    });

    if ('delivery' in admitted)
      return admitted.delivery.mode === 'queue' ? 'waits' : 'sent';

    await this.dispatch.enqueueInTransaction(tx, {
      runId: admitted.runId,
      chatId,
      userId: ownerUserId,
      modelId: admitted.modelId,
      userMessage: admitted.userMessage,
    });

    return 'sent';
  }

  /** Whether the owner can still send in a Chat. */
  async isOpen(tx: Db, chatId: string, ownerUserId: string): Promise<boolean> {
    const chat = await new ChatsRepository(tx).findById(chatId, ownerUserId);

    return chat !== undefined && chat.archivedAt === null;
  }
}

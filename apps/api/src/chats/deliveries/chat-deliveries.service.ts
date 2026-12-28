import { PendingChatDeliveries } from '../pending-chat-deliveries';
import { MonitorRegistry } from '../../runs/monitor-registry';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { assertNotArchived } from '../../db/assert-not-archived';
import {
  TenantDbService,
  type Db,
  type TenantRunner,
} from '../../db/tenant-db.service';
import {
  InstanceConfigService,
  type InstanceConfigReader,
} from '../../instance-config/instance-config.service';
import {
  ModelsService,
  type ModelSelectionValidator,
} from '../../models/models.service';
import {
  resolveItemRunSettings,
  startItemRun,
} from '../../runs/queue-promotion';
import {
  notifyLiveRunSteering,
  signalEligibleMessage,
} from '../../runs/live-run-signal';
import {
  RunDispatchService,
  type RunDispatcher,
} from '../../runs/run-dispatch.service';
import { claimActiveRunSlot } from '../admission/chat-admission';
import {
  ChatDeliveriesRepository,
  type ChatDeliveryView,
} from '../chat-deliveries.repository';
import { ChatsRepository } from '../chats-repository';
import { QueuePauseRepository } from '../queue-pause-repository';
import { storeSelectionUpdate } from '../selection-update';
import { type ChangeableDeliveryMode } from '../dto/chat-deliveries.dto';
import { RunWaitService } from '../../runs/run-wait.service';
import { retryRunTransaction } from '../../runs/run-transaction';
import type { Chat, Run } from '../../db/schema';

function assertModeChangeAllowed(slot: {
  state: 'free' | 'blocked';
  kind?: Run['kind'];
}): void {
  if (slot.state === 'blocked' && slot.kind === 'compaction') {
    throw new BadRequestException(
      'Pending items cannot be steered or interrupted during compaction',
    );
  }
}

/**
 * The owner's view of the pending items of a Chat (run-steering). Every read
 * and write runs in the owner's tenant scope, so a Chat or an item of another
 * owner is not found.
 */
@Injectable()
export class ChatDeliveriesService {
  @Inject(PendingChatDeliveries)
  private readonly pendingViews?: Pick<PendingChatDeliveries, 'list'>;

  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
    @Inject(ModelsService)
    private readonly models: ModelSelectionValidator,
    @Inject(InstanceConfigService)
    private readonly instanceConfig: InstanceConfigReader,
    @Inject(RunDispatchService)
    private readonly dispatch: RunDispatcher,
    @Inject(RunWaitService)
    private readonly runWait: Pick<RunWaitService, 'wakeForChatInTransaction'>,
    @Inject(MonitorRegistry)
    private readonly monitors: Pick<MonitorRegistry, 'withdraw'>,
  ) {}

  /** The pending items of the Chat, first to deliver first, and its pause. */
  listPending(
    chatId: string,
    userId: string,
  ): Promise<{ items: Array<ChatDeliveryView>; paused: boolean }> {
    return this.tenantDb.runAs(userId, async (tx) => {
      const chat = await new ChatsRepository(tx).findById(chatId, userId);

      if (!chat) throw new NotFoundException(`Chat ${chatId} not found`);

      const items = await (this.pendingViews?.list(tx, chatId, userId) ??
        new ChatDeliveriesRepository(tx).listPendingViews(chatId, userId));

      return { items, paused: chat.queuePausedAt !== null };
    });
  }

  /**
   * Withdraw one pending item and return it with its parts, so the client can
   * put the text back for an edit. One conditional update decides the race
   * with a delivery: an item that is no longer `pending` gets 409, and one
   * that is not an item of the owner's Chat gets 404.
   */
  withdraw(
    chatId: string,
    deliveryId: string,
    userId: string,
  ): Promise<ChatDeliveryView> {
    return retryRunTransaction(() =>
      this.withdrawItem(chatId, deliveryId, userId),
    ).then((result) => {
      if ('error' in result) throw result.error;

      return result;
    });
  }

  private withdrawItem(chatId: string, deliveryId: string, userId: string) {
    return this.tenantDb.runAs(userId, async (tx) => {
      const items = new ChatDeliveriesRepository(tx);
      const current = await items.findById(deliveryId, userId);

      if (current?.chatId === chatId && current.producer === 'chat')
        return { item: await this.withdrawMessage(tx, current), job: null };

      if (
        current?.chatId === chatId &&
        current.producer === 'monitor' &&
        current.senderRef !== null
      ) {
        const changed = await this.monitors.withdraw(
          tx,
          { chatId, ownerUserId: userId },
          { monitorId: current.senderRef, deliveryId },
        );

        if (!changed)
          return {
            error: await this.missOf(items, chatId, deliveryId, userId),
          };
      }

      const withdrawn = await items.withdrawPending(chatId, deliveryId, userId);

      if (withdrawn) {
        if (withdrawn.producer !== 'job') return { item: withdrawn, job: null };
        const view = await items.findView(deliveryId, userId);

        if (view) return view;
        throw new NotFoundException(`Delivery ${deliveryId} not found`);
      }

      throw await this.missOf(items, chatId, deliveryId, userId);
    });
  }

  /**
   * Withdraw a Chat-to-Chat message, which can make a later one eligible for
   * the live Run (chat-messaging). The Chat row lock comes before the item, as
   * at a boundary, and a Run that is about to wait takes it too: that Run sees
   * the withdrawal, or the withdrawal sees its wait and wakes it.
   */
  private async withdrawMessage(
    tx: Db,
    { id, chatId, ownerUserId }: ChatDeliveryView['item'],
  ): Promise<ChatDeliveryView['item']> {
    await new ChatsRepository(tx).lock(chatId, ownerUserId);
    const items = new ChatDeliveriesRepository(tx);
    const withdrawn = await items.withdrawPending(chatId, id, ownerUserId);

    if (!withdrawn) throw await this.missOf(items, chatId, id, ownerUserId);

    await signalEligibleMessage(
      tx,
      { chatId, userId: ownerUserId },
      this.runWait,
    );

    return withdrawn;
  }

  /**
   * Change the mode of one pending item (run-steering D2). The Chat row lock
   * comes first, as in admission, so the change and a Run that completes see
   * each other. With a live Run a `steer` waits for its next step boundary, and an
   * `interrupt` also sends the run-control pointer. An
   * idle Chat starts a Run for the item now, through the code a completion
   * uses; settings a send cannot use leave the item pending, as a send of
   * those settings fails.
   */
  async changeMode(
    chatId: string,
    deliveryId: string,
    mode: ChangeableDeliveryMode,
    userId: string,
  ): Promise<ChatDeliveryView> {
    const { item, job } = await retryRunTransaction(() =>
      this.tenantDb.runAs(userId, async (tx) => {
        const chat = await new ChatsRepository(tx).lock(chatId, userId);

        if (!chat) throw new NotFoundException(`Chat ${chatId} not found`);
        assertNotArchived(chat);

        const items = new ChatDeliveriesRepository(tx);

        await this.requireChangeableItem(items, chatId, deliveryId, userId);
        // The slot comes before the change: expiring a stuck Run pauses the
        // queue behind it, which would move the item changed here back to
        // `queue`.

        const slot = await this.claimSlot(tx, chatId, userId);

        assertModeChangeAllowed(slot);

        const changed = await items.changePendingMode(
          chatId,
          deliveryId,
          userId,
          mode,
        );

        if (!changed)
          throw await this.missOf(items, chatId, deliveryId, userId);

        await new QueuePauseRepository(tx).clear(chatId, userId);

        if (slot.state !== 'blocked')
          return this.startChangedItem(tx, chat, changed);

        await notifyLiveRunSteering(tx, { chatId, userId }, mode, this.runWait);

        return { item: changed, job: undefined };
      }),
    );

    if (job) await this.dispatch.dispatch(job);

    return { item, job: null };
  }

  private async requireChangeableItem(
    items: ChatDeliveriesRepository,
    chatId: string,
    deliveryId: string,
    userId: string,
  ): Promise<ChatDeliveryView['item']> {
    const existing = await items.findById(deliveryId, userId);

    if (existing?.chatId !== chatId)
      throw new NotFoundException(`Delivery ${deliveryId} not found`);

    if (existing.producer !== 'owner')
      throw new BadRequestException('A notice cannot change mode');

    return existing;
  }

  /**
   * Validate the item's settings against the selection the Chat stores, then
   * start its Run. Settings a send cannot use now leave the item pending, as a
   * send of them would fail: the resolver answers the 422 that admission would
   * have answered. The item starts as a derived creator, so it never writes
   * the owner's selector or effort.
   */
  private async startChangedItem(
    tx: Db,
    chat: Chat,
    changed: ChatDeliveryView['item'],
  ) {
    const chats = new ChatsRepository(tx);

    if (changed.settings === null)
      throw new BadRequestException('A notice cannot change mode');

    const resolved = resolveItemRunSettings({
      models: this.models,
      enabledPermissionModes: this.instanceConfig.config.tools.permissionModes,
      settings: changed.settings,
      stored: chat.modelSelection ?? null,
      now: await chats.transactionNow(),
    });

    // A derived creator never writes the owner's selector or effort; it clears
    // a hold this admission dropped.
    await storeSelectionUpdate(chats, chat, resolved);

    const started = await startItemRun(tx, changed, resolved);

    if (!started) throw new ConflictException('Message id already exists');

    return { item: started.delivered, job: started.job };
  }

  private claimSlot(tx: Db, chatId: string, userId: string) {
    return claimActiveRunSlot({
      tx,
      chatId,
      userId,
      dispatch: this.dispatch,
      instanceConfig: this.instanceConfig,
    });
  }

  /** 409 for an item that is no longer pending, else 404. */
  private async missOf(
    items: ChatDeliveriesRepository,
    chatId: string,
    deliveryId: string,
    userId: string,
  ): Promise<Error> {
    const existing = await items.findById(deliveryId, userId);

    return existing?.chatId === chatId
      ? new ConflictException('The item is no longer pending')
      : new NotFoundException(`Delivery ${deliveryId} not found`);
  }
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

import {
  chatDeliveryModes,
  chatDeliveryStates,
  chatJobStates,
  chatMessageKinds,
  type ChatDeliveryProducer,
  type ChatJobState,
  type ChatDeliveryMode,
  type ChatDeliveryState,
  type ChatMessageKind,
} from '../../db/schema';
import { formatJobLocator } from '../../jobs/job-locator';
import { type ChatDeliveryView } from '../chat-deliveries.repository';
import { formatChatLocator } from '../chat-locator';
import { withoutProviderMetadata } from '../provider-metadata-egress';
import { withoutRetainedMedia } from '../retained-media-egress';
import { parseChatCommand } from '../commands/parse-chat-command';
import {
  PERMISSION_MODES,
  type PermissionMode,
} from '../../db/schema/permission-mode';

/**
 * The delivery modes a send may name.
 */
export const SENDABLE_DELIVERY_MODES = ['queue', 'steer', 'interrupt'] as const;

export type SendableDeliveryMode = (typeof SENDABLE_DELIVERY_MODES)[number];

/** The modes a `PATCH` may set: a change to `queue` is never allowed. */
export const CHANGEABLE_DELIVERY_MODES = ['steer', 'interrupt'] as const;

export type ChangeableDeliveryMode = (typeof CHANGEABLE_DELIVERY_MODES)[number];

export class ChangeChatDeliveryDto {
  @ApiProperty({
    enum: CHANGEABLE_DELIVERY_MODES,
    description:
      'The new mode of a pending item. `steer` delivers it at the next step ' +
      'boundary of the live Run; `interrupt` stops the step in flight and ' +
      'delivers it. Either starts a Run for it when the Chat has none.',
  })
  @IsIn(CHANGEABLE_DELIVERY_MODES)
  mode!: ChangeableDeliveryMode;
}

export class ChatDeliveryResponse {
  @ApiProperty({
    format: 'uuid',
    description: 'The delivery id; also the client message id for owner items.',
  })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  chatId!: string;

  @ApiProperty({ enum: ['owner', 'job', 'monitor', 'chat'] })
  producer!: ChatDeliveryProducer;

  @ApiPropertyOptional({ description: 'The job locator of a notice.' })
  job?: string;

  @ApiPropertyOptional({ enum: chatJobStates })
  jobState?: ChatJobState;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'The monitor ID when its source is readable.',
  })
  monitorId?: string;

  @ApiPropertyOptional({
    description:
      'The job locator of a monitor notice when its source is readable.',
  })
  monitorSource?: string;

  @ApiPropertyOptional({
    enum: chatMessageKinds,
    description: 'The kind of a Chat-to-Chat message.',
  })
  messageKind?: ChatMessageKind;

  @ApiPropertyOptional({
    description: 'The locator of the Chat that sent a Chat-to-Chat message.',
  })
  senderLocator?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'The title of the sender Chat when it sent the message, or null for a ' +
      'Chat without a title. Present only for a Chat-to-Chat message.',
  })
  senderTitle?: string | null;

  @ApiProperty({ enum: chatDeliveryModes })
  mode!: ChatDeliveryMode;

  @ApiProperty({ enum: chatDeliveryStates })
  state!: ChatDeliveryState;
  @ApiProperty({
    enum: ['compact'],
    nullable: true,
    description: 'The parsed command, or null for a message item.',
  })
  command!: 'compact' | null;

  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
  })
  parts!: Array<unknown>;

  @ApiPropertyOptional({
    description:
      '`@role` or a model id the item named; absent when it named none and ' +
      "the Chat's stored selection applies",
  })
  selector?: string;

  @ApiPropertyOptional()
  effort?: string;

  @ApiPropertyOptional({ enum: PERMISSION_MODES })
  permissionMode?: PermissionMode;

  @ApiProperty({ format: 'date-time' })
  createdAt!: Date;
}

export class ChatDeliveriesResponse {
  @ApiProperty({
    type: () => [ChatDeliveryResponse],
    description: 'The pending items, first to deliver first.',
  })
  items!: Array<ChatDeliveryResponse>;

  @ApiProperty({
    description:
      'Whether the queue is paused. A paused queue starts none of the pending ' +
      '`owner` items until the owner sends a message, starts a follow-up Run, ' +
      'sends `/compact`, or changes an item to `steer` or `interrupt`.',
  })
  paused!: boolean;
}

/** The sender of a Chat-to-Chat message; no other item has a message kind. */
function chatMessageFields({
  messageKind,
  messageTitle,
  senderRef,
}: ChatDeliveryView['item']) {
  if (messageKind === null || senderRef === null) return {};

  return {
    messageKind,
    senderLocator: formatChatLocator(senderRef),
    senderTitle: messageTitle,
  };
}

export function toChatDeliveryResponse({
  item,
  job,
  monitor,
}: ChatDeliveryView): ChatDeliveryResponse {
  // A Chat-to-Chat message stores the mode of its source Run, which is not a
  // setting that the owner chose for this Chat.
  const settings = item.producer === 'chat' ? null : item.settings;

  return {
    id: item.id,
    chatId: item.chatId,
    producer: item.producer,
    ...(job && {
      job: formatJobLocator(job.kind, job.seq),
      jobState: job.state,
    }),
    ...(monitor && { monitorId: monitor.id, monitorSource: monitor.source }),
    ...chatMessageFields(item),
    mode: item.mode,
    state: item.state,
    command:
      parseChatCommand(item.parts)?.name === 'compact' ? 'compact' : null,
    // The same egress as the history response: retained bytes and provider
    // metadata stay on the server.
    parts: withoutProviderMetadata(withoutRetainedMedia(item.parts)),
    ...(settings?.selector !== undefined && { selector: settings.selector }),
    ...(settings?.effort !== undefined && { effort: settings.effort }),
    ...(settings !== null && { permissionMode: settings.permissionMode }),
    createdAt: item.createdAt,
  };
}

import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  isRecord,
  isString,
  type UnknownRecord,
} from '@workspace/runtime-safety';

import { type Message } from '../../db/schema';
import { TenantDbService, type TenantRunner } from '../../db/tenant-db.service';
import { MessagesRepository } from '../chats-repository';
import { withoutProviderMetadata } from '../provider-metadata-egress';
import { withoutRetainedMedia } from '../retained-media-egress';
import { TOOL_PART_PREFIX } from '../tool-observation-part';

/** One answer for every miss, so it never tells which id was wrong. */
const NOT_FOUND = 'Message content not found';

export type ToolCallBody = {
  input?: unknown;
  output?: unknown;
  errorText?: string;
};

/**
 * What the owner history leaves out of a message (`owner-chat-history`): the
 * body of one tool call, and the exact text of its context items. Every miss is
 * one not-found answer, so a foreign id reads the same as a random one.
 */
@Injectable()
export class ChatMessageBodiesService {
  constructor(
    @Inject(TenantDbService)
    private readonly tenantDb: TenantRunner,
  ) {}

  /**
   * `runId` is the Run that the history names for the reply, or undefined when
   * it names none. A Regenerate reuses the message row, and a provider can reuse
   * a call id, so the message and the call alone do not name one body.
   */
  async toolCall(input: {
    userId: string;
    chatId: string;
    messageId: string;
    toolCallId: string;
    runId: string | undefined;
  }): Promise<ToolCallBody> {
    const message = await this.message(input);

    const part = clientParts(message).find(
      (candidate) =>
        isString(candidate['type']) &&
        candidate['type'].startsWith(TOOL_PART_PREFIX) &&
        candidate['toolCallId'] === input.toolCallId,
    );

    if (part === undefined || replyRunId(message) !== input.runId) {
      throw new NotFoundException(NOT_FOUND);
    }

    return {
      input: part['input'],
      output: part['output'],
      ...(isString(part['errorText']) && { errorText: part['errorText'] }),
    };
  }

  /** The context items of one message in stored order, with their text. */
  async contextItems(input: {
    userId: string;
    chatId: string;
    messageId: string;
  }): Promise<Array<UnknownRecord>> {
    return clientParts(await this.message(input)).filter(
      (part) => part['type'] === 'data-context',
    );
  }

  /** The owner's settled message; a reply that is still running has no reader. */
  private async message(input: {
    userId: string;
    chatId: string;
    messageId: string;
  }): Promise<Message> {
    const message = await this.tenantDb.runAs(input.userId, (tx) =>
      new MessagesRepository(tx).findById(
        input.chatId,
        input.userId,
        input.messageId,
      ),
    );

    if (message === undefined) throw new NotFoundException(NOT_FOUND);

    return message;
  }
}

/** The stored parts without the fields that stay on the server. */
function clientParts(message: Message): Array<UnknownRecord> {
  return withoutProviderMetadata(withoutRetainedMedia(message.parts)).filter(
    isRecord,
  );
}

function replyRunId(message: Message): string | undefined {
  const runId = isRecord(message.usage) ? message.usage['runId'] : undefined;

  return isString(runId) ? runId : undefined;
}

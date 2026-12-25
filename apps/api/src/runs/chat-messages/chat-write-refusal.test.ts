import {
  chatNotFound,
  chatWriteRefusal,
  writeChainLimitReached,
} from './chat-write-refusal';

describe('the refusals of a write on a Chat locator', () => {
  it.each([
    [
      'invalid_locator',
      'invalid_path',
      '`write` sends a message to a whole Chat. Use chat://<uuid> with no message number and no selector.',
    ],
    [
      'replace',
      'invalid_input',
      '`replace` does not apply to a Chat. Omit it to send a message.',
    ],
    ['empty_content', 'invalid_input', 'A message to a Chat needs `content`.'],
    ['no_run', 'executor_unavailable', 'This Run cannot send a message.'],
    [
      'own_chat',
      'unsupported_operation',
      'This Run is in that Chat. Write in your reply, or name another Chat.',
    ],
    [
      'archived',
      'conflict',
      'That Chat is archived and takes no messages. The owner must first unarchive it.',
    ],
    [
      'no_owner_message',
      'unavailable',
      'That Chat cannot take a message yet. The owner must first send a message in it.',
    ],
    [
      'cannot_start',
      'unavailable',
      'That Chat cannot start a Run with the current settings, so it takes no message now. Tell the owner.',
    ],
    [
      'not_sent',
      'execution_failed',
      'The message was not sent, and nothing changed in that Chat. It is safe to try this write again.',
    ],
  ] as const)('%s', (reason, type, message) => {
    expect(chatWriteRefusal(reason)).toEqual({
      status: 'error',
      type,
      message,
    });
  });

  it('answers as a read does for a Chat that it cannot find', () => {
    expect(chatNotFound()).toEqual({
      status: 'error',
      type: 'not_found',
      message: 'The Chat resource was not found.',
    });
  });

  it('The model reads the refusal', () => {
    expect(writeChainLimitReached(100)).toEqual({
      status: 'error',
      type: 'rate_limited',
      message:
        'The limit of 100 Chat-to-Chat messages for this chain of work is reached. Do not try this write again. Finish your reply and state where the work stands.',
    });
  });
});

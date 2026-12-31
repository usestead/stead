import { ChatMessageBodiesController } from './chat-message-bodies.controller';

describe('ChatMessageBodiesController', () => {
  const toolCall = vi.fn();
  const contextItems = vi.fn();

  const controller = new ChatMessageBodiesController({
    toolCall,
    contextItems,
  });

  it('reads one tool call body as the signed-in user', async () => {
    toolCall.mockResolvedValueOnce({ input: { path: 'a.md' }, output: 'text' });

    await expect(
      controller.readToolCallBody(
        'user-1',
        { chatId: 'chat-1', messageId: 'message-1', toolCallId: 'call-1' },
        { runId: 'run-1' },
      ),
    ).resolves.toEqual({ input: { path: 'a.md' }, output: 'text' });
    expect(toolCall).toHaveBeenCalledWith({
      userId: 'user-1',
      chatId: 'chat-1',
      messageId: 'message-1',
      toolCallId: 'call-1',
      runId: 'run-1',
    });
  });

  it('lists the context items as the signed-in user', async () => {
    contextItems.mockResolvedValueOnce([{ type: 'data-context' }]);

    await expect(
      controller.listMessageContextItems('user-1', {
        chatId: 'chat-1',
        messageId: 'message-1',
      }),
    ).resolves.toEqual({ items: [{ type: 'data-context' }] });
    expect(contextItems).toHaveBeenCalledWith({
      userId: 'user-1',
      chatId: 'chat-1',
      messageId: 'message-1',
    });
  });
});

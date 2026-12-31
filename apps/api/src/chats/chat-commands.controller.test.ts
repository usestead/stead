import { ChatCommandsController } from './chat-commands.controller';
import { parseChatCommand } from './commands/parse-chat-command';

describe('ChatCommandsController', () => {
  it('lists the commands with their arguments and origins', () => {
    expect(new ChatCommandsController().listChatCommands()).toEqual({
      items: [
        {
          name: 'rename',
          argument: '[title]',
          description: 'Rename this Chat, or let a model name it.',
          origin: 'built-in',
        },
        {
          name: 'compact',
          argument: '[focus]',
          description: 'Replace earlier messages with a summary.',
          origin: 'built-in',
        },
      ],
    });
  });

  it('lists only names that a send runs', () => {
    for (const { name } of new ChatCommandsController().listChatCommands()
      .items) {
      expect(
        parseChatCommand([{ type: 'text', text: `/${name} some text` }]),
      ).toEqual({ name, argument: 'some text' });
    }
  });
});

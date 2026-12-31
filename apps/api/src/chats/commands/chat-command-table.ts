/**
 * Every command of the message route: its parser recognizes exactly these
 * names, and `GET /api/v1/commands` lists them (composer-completion D4).
 */
export const CHAT_COMMANDS = [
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
] as const;

export type ChatCommandName = (typeof CHAT_COMMANDS)[number]['name'];

/** What the bot itself says. None of it is an answer of an assistant. */
export const BOT_TEXTS = {
  linked: (account: string) =>
    `This Telegram account is linked to the Stead account ${account}. ` +
    'If that is not your account, send /unlink.',
  codeNotOpen:
    'This link was used or is too old. Get a new link in the settings of Stead.',
  accountTaken:
    'This Telegram account is linked to another Stead account. ' +
    'Send /unlink here first, then get a new link in the settings of Stead.',
  unlinked: 'The link to Stead is removed.',
  commands:
    'I know three commands: /new starts another Chat, /unlink removes the link ' +
    'to Stead, and /start shows it. Use Stead for everything else.',
  newChat: 'Your next message starts a new Chat.',
  textOnly: 'I read text only.',
  waits: 'Your message waits for the end of the work in this Chat.',
  refused:
    'Stead cannot start work with the settings of this Chat. Open Stead to see them.',
  notAccepted: 'Stead could not accept this message. Send it again later.',
};

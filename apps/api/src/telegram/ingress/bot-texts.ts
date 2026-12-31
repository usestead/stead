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
  notAccepted: 'Stead could not accept this message. Send it again later.',
};

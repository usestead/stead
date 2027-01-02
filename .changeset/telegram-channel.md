---
"api": minor
---

- **Operators:** `channels.telegram` turns on a Telegram bot, with its token and
  an optional Bot API origin. The bot is read by long poll, so Stead needs no
  public address. Requests to the Bot API are not reported to Sentry, because
  their path holds the token.
- An owner links their Telegram account with a one-time link that expires after
  10 minutes, and removes it in Stead or with `/unlink`.

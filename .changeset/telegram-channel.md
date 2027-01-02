---
"api": minor
"web": minor
---

- **Operators:** `channels.telegram` turns on a Telegram bot, with its token and
  an optional Bot API origin. The bot is read by long poll, so Stead needs no
  public address. Requests to the Bot API are not reported to Sentry, because
  their path holds the token.
- An owner links their Telegram account with a one-time link that expires after
  10 minutes, and removes it in Stead or with `/unlink`.
- A text to the bot is an owner send in one Chat, which the first message
  creates. It steers a live Run and always has the permission mode `default`; a
  live Run with more authority does not take it. `/new` starts another Chat.
- What a Run replies in that Chat returns to Telegram as plain text, also when a
  background job, a monitor, or a subagent starts the Run later. It stops once
  the owner sends in the web client.
- Settings has a Telegram page, which says what Telegram can read before an owner
  links. Operators set up the bot as
  [Telegram](../docs/product/operator/telegram.md) describes.

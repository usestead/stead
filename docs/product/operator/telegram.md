---
summary: "Set up a Telegram bot so that owners can send to Stead and get replies in Telegram"
read_when:
  - you are adding, changing, or removing the Telegram bot of an installation
  - you need to know what Telegram can read and who can start work from there
  - the bot does not answer, or Settings says that it is not ready
---

# Telegram

One Telegram bot lets each owner write to their own Chats from Telegram and get
the replies there. An owner links their account in Settings. The bot is a way in
to Stead, not an assistant of its own.

## Before you turn it on

- **Telegram reads the messages.** A chat with a bot has no end-to-end
  encryption. Each message to the bot and each reply passes through Telegram and
  stays there. Stead cannot take a message back. Settings says so before an owner
  links.
- **The Telegram account stands for the owner.** Whoever holds that account can
  start work in Stead. Such work has the permission mode `default`, so the
  permission groups for that mode are what a lost phone can reach. One act raises
  it: the signed-in owner chooses "Steer now" in the web client on a message from
  Telegram that waits behind a `bypass` Run.
- **A link is good for one account.** It works one time, for 10 minutes. The
  person who opens it links their own account.

## Set up the bot

1. Write to [@BotFather](https://t.me/BotFather) in Telegram, send `/newbot`, and
   keep the token.
2. Put the token in the environment of Stead, for example as
   `TELEGRAM_BOT_TOKEN`.
3. Name it in the configuration and restart:

```jsonc
{
  "channels": {
    "telegram": { "token": "{env:TELEGRAM_BOT_TOKEN}" },
  },
}
```

The token must be one whole `{env:}` or `{path:}` value. Stead reads the bot by
long poll, so it needs no public address, only a way out to
`https://api.telegram.org`. The address rules of the
[`read` permission group](tool-call-permissions.md) apply to that request too: a
rule that rejects the address of the server also stops the bot.

The bot must have no webhook and no other program that reads its updates.
Telegram gives them to one reader only.

`channels.telegram.apiOrigin` names a
[Bot API server of your own](https://core.telegram.org/bots/api#using-a-local-bot-api-server),
for example `http://127.0.0.1:8081`. That server still talks to Telegram.

## What an owner does

- **Link.** Settings, Telegram, "Link Telegram", then Start in Telegram. The bot
  answers with the Stead account it now belongs to.
- **Write.** A text goes to the current Chat, and the first one creates it.
  During a Run it reaches that Run at its next step. `/new` starts another Chat.
- **Read.** What a Run replies comes back as plain text. That includes a Run that
  a background job, a monitor, or a subagent starts later. It ends when the owner
  sends in that Chat from the web client, and starts again with the next message
  from Telegram. One Run sends at most five messages, and the rest is in Stead.
- **Unlink.** "Remove link" in Settings, or `/unlink` in Telegram.

A message waits when the live Run of the Chat has more authority than `default`.
It then starts a Run of its own. The bot reads text only.

## When it does not work

The log of the API process names each failure without the token.

| Log                                        | Meaning                                                                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `Telegram getMe failed: unauthorized`      | The token is wrong or was revoked.                                                                                         |
| `Telegram getUpdates failed: conflict`     | Another program reads the bot, or it has a webhook. Remove it with `deleteWebhook`.                                        |
| `Telegram getMe failed: unreachable`       | The server cannot be reached, or the `read` rules reject its address.                                                      |
| `Telegram sendMessage failed: forbidden`   | The owner blocked the bot, or has not started it.                                                                          |
| `Telegram did not take the reply of Run …` | One part of a reply did not arrive. Stead repeats it for about 15 minutes, but not for `forbidden`. The reply is in Stead. |
| `A Telegram update failed 3 of 3 times: …` | One message was given up. The bot told the owner, and the next messages are not held up.                                   |

Stead logs a failure that lasts one time and tries again every 15 seconds.

## Change or remove the bot

Links hold the Telegram account, not the bot. After a change to another bot the
links stay, but each owner must press Start in the new bot before it can write to
them.

Without `channels.telegram`, Stead sends nothing to Telegram. The links stay in
the database, and they work again when you add a bot. Each owner can still remove
their link in Settings.

## Processes

Each API process can poll the bot, and one does at a time. When it stops, another
continues within five minutes. A dedicated worker takes no part: it only requests
the replies of the Runs it ends. See [scaling](scaling.md).

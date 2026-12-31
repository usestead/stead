# Proposal

## Why

An owner reaches Stead only through its web client. On a phone that means to open a browser, sign in,
and wait on a page. A background result, a subagent's answer, or a monitor event reaches nobody until
the owner comes back. Leo named other channels, Telegram first, as a focus on 2026-12-31. The tracker
[#42](https://github.com/usestead/stead/issues/42) asks for one channel on the Run system with explicit
identity links. The datastore has held the identity table for it since the identity work.

## What Changes

- The operator sets one Telegram bot token. Stead then reads the bot's messages by long poll, so an
  installation without a public address works.
- An owner links their Telegram account in Settings with a one-time link. Only a linked account can
  start anything.
- A text message to the bot is an owner send in one Stead Chat. It starts a Run, or steers the live
  one. `/new` begins another Chat, and `/unlink` removes the link.
- What each Run after such a message replies comes back to Telegram. That includes Runs
  that a background job, a monitor, or a subagent starts later. A failed Run sends a short notice.
- The owner sees and removes the link in Settings.

## Non-goals

- Groups, channels, and more than one bot.
- Images, voice, and files in either direction. The bot answers that it reads text only.
- Streamed text, typing status, and formatted replies. A reply is plain text.
- A command that stops a Run, picks a model, or picks an old Chat. The web client has them.
- Webhooks. They need a public address and a second ingress path.
- Discord, and a channel interface for several channels. The second channel decides what is common.
- Bots with a persona of their own.

## Assumptions

- Leo delegated contract decisions on 2026-12-31 and asked not to be consulted, so this proposal
  settles its open questions and names them in the design.
- VISION lists "multi-channel bots" as a deferral. This change is a Surface for the owner's own Chats,
  with no agent identity of its own.
- The Telegram Bot API keeps an update for 24 hours, confirms it by `offset`, and limits a text
  message to 4,096 characters ([Bot API](https://core.telegram.org/bots/api)).

## Capabilities

### New Capabilities

- `telegram-channel`: the bot connection, the owner link, inbound messages, replies, and the settings.

### Modified Capabilities

- `external-identities`: channel ingress resolves an identity through a service context that can read
  the mapping of one provider and nothing else.

## Impact

- `apps/api`: one configuration entry, three tables with forced RLS, one column of `chats`, a poll chain
  and a reply queue in the API process, and three owner routes. Also an outgoing-request rule for Sentry,
  packaged bot texts, and the regenerated clients.
- `apps/web`: a Telegram section in Settings.
- Documentation: an operator page with the disclosure, the threat model, the glossary, and SPEC §19.

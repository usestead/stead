# Design

## Context

See [proposal.md](proposal.md) for the motivation. Paths are relative to `apps/api/src`.

What ships and shapes the approach:

- `external_identities` maps `(provider, external_subject)` to one user under forced RLS, and its
  comment reserves the read for channel ingress.
- `ChatLoopService` admits an owner send in one transaction, and enqueues the Run after it. With
  `delivery: "steer"` the message joins a live Run, or starts one in an idle Chat. The first message
  creates the Chat. A second send of a stored message id answers 409. Its public methods open a stream.
- `RunDispatchService.enqueueInTransaction` enqueues a Run in the transaction of its caller.
- `GithubPullRequestPoller` (`github/pull-request/poller.ts`) is a poll chain: a job observes, writes,
  and sends its successor. A cron with a key restarts a broken chain, and a `stately` queue keeps one.
- `RunDispatchService.enqueueMessageReply` enqueues what an ended Run owes in the transaction that
  ends it.
- `createApiFetch` (`web/api-fetch.ts`) reaches one fixed origin with pinned addresses. It aborts a
  request that has no response headers after 10 seconds.
- A steer that a Run takes is stored as a new message, together with other pending items. A steer
  during the final answer closes that answer as one reply, and the Run writes another.

### Prior art

- **OpenClaw** routes a channel peer to a stable session
  ([reference](../../../docs/research/harnesses/openclaw.md)).
- **Empryo** uses a one-shot code with a lifetime and a lockout per surface
  ([reference](../../../docs/research/harnesses/empryo.md)).
- **Mercury Agent** treats a phone that messages the daemon as a Surface, not as an executor
  ([reference](../../../docs/research/harnesses/mercury-agent.md)).

## Goals / Non-Goals

**Goals:** send to Stead and get results from a phone without a public address; one owner per Telegram
account; no second path for a send.

**Non-Goals:** the list in the proposal, and any change to how a send, a steer, or a Run works.

## Decisions

### D1. Long poll in a chain, not a webhook

One job calls `getUpdates` with a 7-second wait and at most 20 updates, handles them in order, and
sends its successor. The wait stays below the header limit of the client. A cron with the bot's key
restarts a broken chain each minute.

The channel runs in the API process, as the module `telegram` of the application. It needs the owner
admission of `chats`, which a dedicated worker does not load, and each installation has an API process.
A worker that ends a Run only enqueues.

The queue keeps one job per bot, with an expiry of 60 seconds. A killed process can leave its job active
until then, so the next one starts within five minutes. A job that lives past its expiry could meet its
successor. A poller reads the revision of the bot row before it asks for updates, and each update moves
it with a compare-and-set. A poller that loses stops.

A webhook answers faster. It needs a public HTTPS address, which a home installation often lacks.

### D2. One transaction holds an update and its effect

The effect of an update and the new `offset` commit together. For a message this is one transaction:
the owner send, its enqueued Run, the current Chat, and the offset. So a crash repeats nothing and loses
nothing, and no derived message id is necessary. The Stead message id is random. `retryRunTransaction`
wraps the whole transaction, so a deadlock is no failure of the update.

`next_offset` is set by an update and cleared after the next successful poll, which confirmed it.
Telegram can restart its update ids after a quiet week, so an old offset would hide new messages. Stead can
also stop before that poll. The row therefore holds the time of the offset, and a poller ignores one older
than 24 hours. Telegram keeps an update no longer than that, so there is nothing left to confirm.

A refusal for good, such as a send with no usable model, moves the offset and answers its text. An
error rolls back, and the next job repeats the update. After three failures Stead logs the kind of the
failure, moves on, and tells a linked owner that the message was not accepted. When the datastore is down, that count cannot be stored, so nothing is skipped.

The bot sends its own answers after the commit, one attempt each, and no update of the poll waits for them. A lost
answer is better than a stalled chain.

### D3. The owner starts the link, Telegram proves the account

The owner asks for a link in Settings. Stead stores the hash of a random 128-bit code for ten minutes
and shows `https://t.me/<bot>?start=<code>`. The Start button sends the code from the owner's Telegram
account. One transaction of the owner deletes the code, stores the identity
`(telegram, <Telegram user id>)`, and replaces the last link.

The bot then names the Stead account by its email address, or by its name without one, and says that
`/unlink` removes the link.
Without that, a person who opens the link of someone else would send their messages to a stranger.
Settings shows the Telegram name, so the owner sees when another person used the link.

A code that the bot shows and the owner types on the web was the alternative. It lets a stranger start
the exchange, and it costs the owner a copy between devices.

One owner has one Telegram account, and one Telegram account has one owner. An account that belongs to
another owner is refused, and `/unlink` frees it.

### D4. Tables and policies

| Table                     | Key and constraints                                                                                           | Policies                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `telegram_bots`           | bot id; username, `next_offset`, revision, failure count                                                      | all commands with the marker                                    |
| `telegram_links`          | owner; unique identity with a cascading foreign key on identity and owner; current Chat without a foreign key | all commands for the owner                                      |
| `telegram_link_codes`     | owner, so a new code replaces the last; unique hash; expiry                                                   | all commands for the owner, and `SELECT` with the marker        |
| `external_identities`     | as shipped                                                                                                    | as shipped, and `SELECT` of the provider `telegram` with marker |
| `chats` (`owner_surface`) | `web` or `telegram`, default `web`                                                                            | as shipped                                                      |

The marker is the transaction setting `app.channel_ingress = 'telegram'`, set in one module, as the
GitHub poll sets its own. A short transaction with the marker resolves the sender to an owner. The effect
then runs under `runAs` for that owner and reads the link again. The same transaction sets the marker
only to move the offset, as its last statement, because the marker and the owner together would admit
the rows of each owner.

The current Chat has no foreign key, so the deletion of a Chat locks no link, and a Chat that is gone
counts as none. Admission locks the Chat, and then the link is written. When that write finds no link,
the owner removed it meanwhile, and the whole transaction rolls back.

### D5. One current Chat per link

A message goes to the current Chat as a steer. Without a current Chat, or when it is archived, the
message starts a new Chat. `/new` clears the current Chat, and text after `/new` is the first message.

`chats` gets a root file with one function that admits an owner send in the transaction of its caller
and enqueues the Run there. The HTTP route keeps its own path over the same admission.

The send has the permission mode `default`, which each configuration enables. A steer takes the mode of the live
Run, so a steer into a `bypass` Run would act with `bypass`. Under the slot lock, admission therefore
stores the message as a queue item when the live Run has more authority than the send. The bot says that
the message waits. The signed-in owner can still raise it in the web client, with "Steer now" on the
waiting message or with a Regenerate or Continue in another mode. That is an act of the owner on a text
they see, as when they paste it. The replies of that live Run then go to Telegram too, because the owner is there now. A phone is easier to lose than a signed-in browser. An owner setting can come later.

### D6. Which Runs answer

Admission writes the surface of each owner send to `chats.owner_surface`: in the insert for the first
message, and in the update that moves the Chat up for each later one. A Continue, a Regenerate, and a
`/compact` on the web are no sends, so they keep the value. The end of a Run enqueues a reply job in its
terminal transaction when that value is `telegram` and the channel is configured.
So a job notice, a monitor, or a subagent that finishes later still reaches the phone. An owner who
moved to the web client gets no copy. The value does not depend on how a steer is stored or merged.

`completed` always sends the final reply. A second message during the answer closes that answer and
starts another reply, so an earlier reply is sent too, in order, when it is complete and ends with text.
An earlier reply that ends with a tool call is narration, and an aborted one or one with an error is a
fragment. They are not sent. `failed` and `expired` send one packaged sentence. `cancelled` and a
compaction Run send nothing. After `/new`, the last Chat still answers for the Run it had. Its text then
starts with the title of that Chat.

### D7. Text only, one part per job

A reply is plain text without a parse mode, because one unbalanced character makes Telegram refuse a
whole formatted message. Text above 4,096 UTF-16 units is divided at the last line end that fits, or
inside a line without one. One Run sends at most five messages. Above that, earlier replies are
left out first, the oldest before the others. Only a final reply that needs more than five messages by
itself is cut, and its last message says that the rest is in Stead.

One job sends one part and enqueues the next. The id of a job derives from the Run, the part, and the
count of rate limits, so a repeated job cannot start a second chain. Telegram has no idempotency key: a
crash after a send and before the job completes sends that part again. The job carries whether the
messages name their Chat, and the division leaves room for the longest title. So `/new` or a new title
between two parts moves no cut. A 429 enqueues the same part for
the time that Telegram names, under the next count. The replies of two Chats can alternate. A 403 means that the owner blocked the bot, and it ends the
reply. Each job reads the link again, so an unlink stops the parts that remain. It does not read the surface again:
the end of the Run decided it, and a send in the web client then leaves no half of a reply on the phone.

### D8. The token stays out of text and traces

The Bot API carries the token in the URL path. The client builds the URL in one place. It returns the
method and the kind of a failure, and never the URL that the transport reports. The token is a protected
value of the configuration.

The Sentry integration for outgoing requests records the path in spans and breadcrumbs. Its
`ignoreOutgoingRequests` option gets a rule for the shape `/bot<id>:<secret>/`, because Sentry starts
before the configuration is read.

`apiOrigin` can name a self-hosted Bot API server. The browser and integration tests use the same
setting, so no test needs a bypass. The address rejects of the `read` group also apply to it.

### D9. Commands

`/start`, `/new`, and `/unlink` are the commands. `/compact` and `/rename` belong to the web client, so
they get an answer with these three. So does a message that is only an unknown command. Other text that
starts with a slash, such as a path, is a message.

## Threats

- **T1. A stranger writes to the bot.** → Without a link, only `/start` with a code gets an answer, and
  it is a fixed text. Nothing is stored. A test sends a message from an unlinked account.
- **T2. A code is guessed or replayed.** → 128 random bits, a hash at rest, ten minutes, one use.
- **T3. Another owner's Chat is reached.** → The identity resolves to one owner, and each later read and
  write runs under that owner's RLS. A negative test covers the link, the send, and the reply.
- **T4. A lost phone.** → No message from Telegram acts with `bypass` without an act of the signed-in
  owner (D5), and the owner removes the link
  in Settings. The removal takes effect for the next update and for a reply part that is not sent yet.
- **T5. The token leaks.** → D8, with a test that fails a request and reads the error, the log, and what
  Sentry would send.
- **T6. Telegram reads the text.** → A bot chat is not end-to-end encrypted. The operator page and the
  Settings section say so before the owner links.
- **T7. Forwarded text instructs the assistant.** → It is an owner send, as text that the owner pastes
  in the web client. The permission mode bounds the result.
- **T8. A person opens the link of someone else.** → The bot names the Stead account and offers
  `/unlink`. The owner sees the Telegram name in Settings.
- **T9. The link leaks to another person within ten minutes.** → That person gets the access of an owner
  send until the owner removes the link. Settings says to keep the link private.

## Risks / Trade-offs

- **R1. A stranger can slow the bot.** → Each `/start` costs one lookup and one answer that nothing waits
  for. A block list is for a later change.
- **R2. Raw Markdown in a reply looks rough.** → Accepted for the first slice. Formatted text needs a
  converter with an escape rule for each entity.
- **R3. A long Run looks like silence.** → A typing status is cheap to add later.
- **R4. A queue item waits for a Run that then fails.** → The queue pauses, as it does for the web client,
  and the owner continues there.
- **R5. Another reader or a webhook of the same bot blocks the poll.** → Stead logs it. The operator page
  says that the bot must have no webhook.

## Migration Plan

One migration adds three tables, one column, and the policies of D4. No data step. Without the configuration entry nothing
starts. To roll back, remove the entry and start the older revision; the tables stay unused.

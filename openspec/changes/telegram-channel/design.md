# Design

## Context

See [proposal.md](proposal.md) for the motivation. Paths are relative to `apps/api/src`.

What ships and shapes the approach:

- `external_identities` maps `(provider, external_subject)` to one user under forced RLS, and its
  comment reserves the read for channel ingress.
- `ChatLoopService` admits an owner send. A message id makes it idempotent, and `delivery: "steer"`
  joins a live Run or starts one in an idle Chat. The first message creates the Chat.
- `GithubPullRequestPoller` (`github/pull-request/poller.ts`) is a poll chain: a job observes, writes,
  and sends its successor. A cron with a key restarts a broken chain, and a `stately` queue keeps one.
- `RunDispatchService.enqueueMessageReply` enqueues what an ended Run owes in the transaction that
  ends it. `finalReplyOf` (`runs/chat-messages/final-reply.ts`) reads the visible text.
- `createApiFetch` (`web/api-fetch.ts`) reaches one fixed origin with pinned addresses.

### Prior art

- **OpenClaw** routes a channel peer to a stable session, and pairs an unknown sender with a code
  that the operator approves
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

One job calls `getUpdates` with a 25-second wait, handles the updates in order, and sends its
successor. A cron with the bot's key restarts a broken chain each minute. The queue policy keeps one
job per bot, so two processes never poll the same bot; Telegram answers a second reader with 409.
The chain runs on each process that consumes `runs`, as the GitHub poll does.

A webhook answers faster. It needs a public HTTPS address, which a home installation often lacks.

### D2. An update is confirmed after its effect

`telegram_bots` holds the bot id, its username, and the next `offset`. Each update is handled, and then
the offset moves past it in a transaction of its own. A crash between the two repeats the update. The
Stead message id is a UUID derived from the bot, the Telegram chat, and the Telegram message, so the
admission finds the stored message and starts nothing.

An error of the datastore stops the chain before the offset moves, and the cron tries again. An update
that Stead refuses for good, such as a send with no usable model, answers its text and moves on. One
bad update cannot block the bot.

### D3. The owner starts the link, Telegram proves the account

The owner asks for a link in Settings. Stead stores the hash of a random 128-bit code for ten minutes
and shows `https://t.me/<bot>?start=<code>`. The Start button sends the code from the owner's Telegram
account. Stead then stores the identity `(telegram, <Telegram user id>)`. A code works once, and a new
code replaces the old one.

A code that the bot shows and the owner types on the web was the alternative. It lets a stranger start
the exchange, and it costs the owner a copy between devices.

One owner has one Telegram account, and one Telegram account has one owner. A second link of the owner
replaces the first. An account that belongs to another owner is refused.

### D4. Ingress reads through a service context

A poll job has no owner until the identity resolves. `external_identities` and `telegram_link_codes` get
one more policy that admits `SELECT` while the transaction setting `app.channel_ingress` is `telegram`,
and only for rows of that provider. The code sets it in one module and clears it after the lookup. Each
write then runs under `runAs` for the resolved owner.

### D5. One current Chat per link

`telegram_links` holds the owner, the current Chat, and the id of the last message that came from
Telegram. A message goes to the current Chat with `delivery: "steer"`. Without a current Chat, or when
it is archived or deleted, the message starts a new Chat. `/new` clears the current Chat.

The send has the permission mode `default`. When the operator does not enable it, the send has
`read-only`, and with neither the bot says that it cannot start a Run. A phone is easier to lose than a
signed-in browser, so `bypass` is out of reach here. An owner setting can come later.

### D6. Which Runs answer

The end of a Run enqueues a reply job in its terminal transaction when the Chat is the current Chat of
a link. The job sends the final reply only while the newest owner message of the Chat is the last one
from Telegram. So a job notice, a monitor, or a subagent that finishes later still reaches the phone,
and an owner who moved to the web client gets no copy of each reply.

`completed` sends the visible text. `failed` and `expired` send one packaged sentence. `cancelled` sends
nothing. A compaction Run sends nothing.

### D7. Text only

A reply is plain text without a parse mode, because one unbalanced character makes Telegram refuse a
whole formatted message. A reply above 4,096 characters is divided at line ends, up to five messages.
The last one then says that the rest is in Stead. A 429 waits for the time that Telegram names.

Telegram has no idempotency key. A crash after a send and before the job completes sends that reply
again. The job id is the Run id, so nothing else repeats it.

### D8. The token stays out of text

The Bot API carries the token in the URL path. The client builds the URL in one place, and each error
and log names the method only. The token is a protected value of the configuration, so the redaction
covers it too.

`apiOrigin` can name a self-hosted Bot API server. The browser and integration tests use the same
setting, so no test needs a bypass.

## Threats

- **T1. A stranger writes to the bot.** → Without a link, only `/start` gets an answer, and it is a
  fixed text. Nothing is stored. A test sends a message from an unlinked account.
- **T2. A code is guessed or replayed.** → 128 random bits, a hash at rest, ten minutes, one use.
- **T3. Another owner's Chat is reached.** → The identity resolves to one owner, and each later read and
  write runs under that owner's RLS. A negative test covers the link, the send, and the reply.
- **T4. A lost phone.** → `bypass` is unreachable, and the owner removes the link in Settings. The
  removal takes effect for the next update and for a reply that is not sent yet.
- **T5. The token leaks.** → D8, with a test that fails a request and reads the error and the log.
- **T6. Telegram reads the text.** → A bot chat is not end-to-end encrypted. The operator page and the
  Settings section say so before the owner links.
- **T7. Forwarded text instructs the assistant.** → It is an owner send, as text that the owner pastes
  in the web client. The permission mode bounds the result.

## Risks / Trade-offs

- **R1. A poll holds a job for 25 seconds.** → It is one job per installation, outside the Run slots.
- **R2. Raw Markdown in a reply looks rough.** → Accepted for the first slice. Formatted text needs a
  converter with an escape rule for each entity.
- **R3. A long Run looks like silence.** → A typing status is cheap to add. It needs the live Run state
  in the poll job, which this slice does not have.

## Migration Plan

One migration adds three tables and two policies. No data step. Without the configuration entry nothing
starts. To roll back, remove the entry and start the older revision; the tables stay unused.

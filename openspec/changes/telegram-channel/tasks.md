# Tasks

Track [#42](https://github.com/usestead/stead/issues/42) through
[Project tracking](../../../docs/development/project-tracking.md). On 2026-12-31 Leo named channels as a
focus and delegated their contract, so the implementation layers are published above this proposal
before its review. Merge still needs Leo's permission.

## Delivery graph

```text
master <- telegram-channel/proposal
       <- telegram-channel/link
       <- telegram-channel/messages
       <- telegram-channel/settings
       <- telegram-channel/finalize
```

| Layer | Branch                      | Parent     | Owns                                                                                                          | Authored estimate | Closes       |
| ----- | --------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------- | ----------------: | ------------ |
| 1     | `telegram-channel/link`     | `proposal` | The configuration, the tables and policies, the client, the poll chain, `/start`, `/unlink`, the owner routes |            ~1,900 | none         |
| 2     | `telegram-channel/messages` | `link`     | The admission in the transaction of a caller, the send, `/new`, the current Chat, and the replies             |            ~1,800 | none         |
| 3     | `telegram-channel/settings` | `messages` | The Settings section, the operator page, and the product E2E                                                  |              ~800 | `Closes #42` |
| F     | `telegram-channel/finalize` | `settings` | Spec sync, task records, and archive                                                                          |                ~0 | none         |

The layers stay linear: each reads what the one below adds. Layer 1 moves past a text message without an
answer. The channel is off without a token, so each layer leaves `master` working. The operator page that
names the setting comes in layer 3. Layer 1 creates `.changeset/telegram-channel.md`; later layers amend
it.

## 1. `telegram-channel/link`

- [x] 1.1 Add `channels.telegram` to the configuration, the loader, and the published JSON Schema, with the token as a protected value. Verify with loader tests for no entry, a bad origin, and the redaction of the token.
- [x] 1.2 Add the tables, the column `chats.owner_surface`, and the policies of D4. Verify that `pnpm db:generate` then reports no change and that `db:check` passes. Verify each scenario of the modified `external-identities` requirement, and a denied read of each new table without the marker and for another owner, with integration tests. One test proves that the marker is set after each owner read of a transaction.
- [x] 1.3 Add the Bot API client over `createApiFetch`, and the outgoing-request rule for Sentry (D8). Verify each scenario of "The token is never shown", a 429 with its wait, a 403, and a malformed answer with unit tests. Read what a test transport of Sentry gets.
- [x] 1.4 Add the queue to `asyncapi.queues.yaml` and the poll chain in the API process (D1, D2). Verify "One process handles the updates of a bot" with two pollers over the same updates, "One update cannot block the bot", "Update ids restart", and "No token" with integration tests against a scripted Bot API server, and the bound of five minutes from the expiry of a poll and the minute of its cron.
- [x] 1.5 Add the link codes, `/start`, `/unlink`, and the owner routes (D3, D9). Verify each scenario of "The owner links their Telegram account", "One Telegram account has one owner", "An account without a link starts nothing", and the API side of "The owner sees and removes the link" with integration tests. Another owner is one of them. Verify a clean second regeneration of the clients.
- [x] 1.6 Add the threats to the threat model, the glossary terms, SPEC §19, and the changeset. Verify `pnpm lint:markdown`.

## 2. `telegram-channel/messages`

- [x] 2.1 Give `chats` a root function that admits an owner send in the transaction of its caller and enqueues the Run there (D5). Write `owner_surface` for each owner send, also in the insert of a new Chat. Verify that the HTTP send and its tests do not change, and that a rolled-back caller leaves no message, Run, or job.
- [x] 2.2 Send a text message, keep the current Chat, and add `/new` and the answers (D5, D9). Verify each scenario of "An update has its effect one time", "A text message is an owner send", "The bot has three commands", "A message that is not text gets an answer", and "A message from Telegram starts no work with the mode bypass" with integration tests.
- [x] 2.3 Enqueue and send the replies of an ended Run (D6, D7). Verify each scenario of "The replies of a Run return to Telegram", "A failed Run sends a notice", and "A long reply is divided" with integration tests, and the division over seeded texts: the parts hold the complete text, and no part exceeds the limit.
- [x] 2.4 Prove the isolation of the send and the reply between two linked owners with negative integration tests.

## 3. `telegram-channel/settings`

- [ ] 3.1 Add the Telegram section to Settings, which reads the state again while a code is open. Verify with stories for not ready, not linked, waiting for Start, linked, and a failed read.
- [ ] 3.2 Correct `docs/product/operator/scaling.md`, whose `web` profile has no consumers now. Write the operator page: the bot, the disclosure, no webhook, the address rejects, and a change to another bot. Verify `pnpm lint:markdown`.
- [ ] 3.3 Add a product E2E against a scripted Bot API server: link an account, send a message, get the reply, and remove the link. Amend the changeset.

## 4. `telegram-channel/finalize`

Create `telegram-channel/finalize` on top of `settings` with `$gh-stack` before `$openspec-sync-specs`
writes.

- [ ] 4.1 Run `$openspec-sync-specs`. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 4.2 Confirm archive readiness: every task above is checked and `openspec status --change telegram-channel` reports all artifacts done.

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

| Layer | Branch                      | Parent     | Owns                                                                                               | Authored estimate | Closes       |
| ----- | --------------------------- | ---------- | -------------------------------------------------------------------------------------------------- | ----------------: | ------------ |
| 1     | `telegram-channel/link`     | `proposal` | The configuration, the tables and policies, the client, the poll chain, `/start`, the owner routes |            ~1,500 | none         |
| 2     | `telegram-channel/messages` | `link`     | The send, `/new`, the current Chat, and the replies                                                |            ~1,300 | none         |
| 3     | `telegram-channel/settings` | `messages` | The Settings section and the product E2E                                                           |              ~700 | `Closes #42` |
| F     | `telegram-channel/finalize` | `settings` | Spec sync, task records, and archive                                                               |                ~0 | none         |

The layers stay linear: each reads what the one below adds. Each merges alone and leaves `master`
working. After layer 1 an owner can link an account and the bot says that messages come later. Layer 1
creates `.changeset/telegram-channel.md`; later layers amend it.

## 1. `telegram-channel/link`

- [ ] 1.1 Add `channels.telegram` to the configuration, the loader, and the published JSON Schema, with the token as a protected value. Verify with loader tests for no entry, a bad origin, and the redaction of the token.
- [ ] 1.2 Add `telegram_bots`, `telegram_links`, and `telegram_link_codes` with forced RLS, and the ingress policies (D2, D4, D5). Verify that `pnpm db:generate` then reports no change and that `db:check` passes, and each scenario of the modified `external-identities` requirement with integration tests.
- [ ] 1.3 Add the Bot API client over `createApiFetch` (D7, D8). Verify "The token is never shown", a 429 with its wait, and a malformed answer with unit tests.
- [ ] 1.4 Add the poll chain (D1, D2). Verify "One process reads the updates of a bot" and "An update has its effect one time" with integration tests against a scripted Bot API server.
- [ ] 1.5 Add the link codes, `/start`, and the owner routes (D3). Verify each scenario of "The owner links their Telegram account", "One Telegram account has one owner", and "An account without a link starts nothing" with integration tests, and a clean second regeneration of the clients.
- [ ] 1.6 Document the channel: the operator page with the disclosure, the threat model, the glossary terms, SPEC §19, and the changeset. Verify `pnpm lint:markdown`.

## 2. `telegram-channel/messages`

- [ ] 2.1 Send a text message through the owner admission with a derived id, and keep the current Chat (D5). Verify each scenario of "A text message is an owner send", "A message that is not text gets an answer", and "A send from Telegram never has the mode bypass" with integration tests.
- [ ] 2.2 Enqueue and send the reply of an ended Run (D6, D7). Verify each scenario of "The final reply returns to Telegram", "A failed Run sends a notice", and "A long reply is divided" with integration tests, and the division at its bounds with unit tests.
- [ ] 2.3 Prove the isolation: an owner's link, send, and reply never reach another owner. Verify with negative integration tests.

## 3. `telegram-channel/settings`

- [ ] 3.1 Add the Telegram section to Settings. Verify with stories for not linked, waiting for Start, linked, and a failed read.
- [ ] 3.2 Add a product E2E against a scripted Bot API server: link an account, send a message, get the reply, and remove the link. Amend the changeset.

## 4. `telegram-channel/finalize`

Create `telegram-channel/finalize` on top of `settings` with `$gh-stack` before `$openspec-sync-specs`
writes.

- [ ] 4.1 Run `$openspec-sync-specs`. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [ ] 4.2 Confirm archive readiness: every task above is checked and `openspec status --change telegram-channel` reports all artifacts done.

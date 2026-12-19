Track the chat-links feature issue ([#2367](https://github.com/usestead/stead/issues/2367)) through
[Project tracking](../../../../docs/development/project-tracking.md). Implementation waits for Leo's
approval of the published proposal revision. [#2331](https://github.com/usestead/stead/issues/2331)
depends on this change and is not closed by it.

## Delivery graph

```text
master <- chat-links/proposal
       <- chat-links/store-and-tools
       <- chat-links/owner-surface
       <- chat-links/finalize
```

| Layer | Branch                       | Parent                       | Owns                                                                                                         | Authored estimate | Closes              |
| ----- | ---------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------: | ------------------- |
| 1     | `chat-links/store-and-tools` | `chat-links/proposal`        | `chat_links` table, RLS, migration, parser, locked store, `link` and `unlink` tools, config, isolation tests |            ~1,300 | none (`Refs #2367`) |
| 2     | `chat-links/owner-surface`   | `chat-links/store-and-tools` | Owner routes, bounded status read, OpenAPI client, the **Changes** section and its stories, docs             |            ~1,700 | `Closes #2367`      |
| F     | `chat-links/finalize`        | `chat-links/owner-surface`   | Spec sync, task records, and archive                                                                         |       ~0 authored | none                |

The feature has no cutover sub-issues: it ships in one stack. The layers stay one linear stack,
because layer 2 reads the table and the parser that layer 1 adds. Each layer merges alone and
leaves `master` working:

- after layer 1, the assistant can link and unlink pull requests, and no surface shows them yet;
- after layer 2, the owner sees and manages the links, and the feature ships.

Create, publish, and rebase each layer with `$gh-stack`. Implement each layer with
`$openspec-apply-change`. Layer 1 creates `.changeset/chat-links.md`; layer 2 amends it.

## 1. `chat-links/store-and-tools`

- [x] 1.1 Add `chat_links` to `apps/api/src/db/schema/` with forced RLS, the composite Chat foreign key with `on delete cascade`, `unique (chat_id, link_key)`, and the origin and Run checks (design D1). Generate the migration. Verify that `pnpm db:generate` then reports no schema changes and that the migration applies on a fresh database.
- [x] 1.2 Add the pull request link parser on top of `parseGithubUrl` (D2). Verify with unit tests for "A copied comment URL becomes the pull request URL", "A pull request sub-page is refused", "An issue URL is refused", "A number above the limit is refused", and that two spellings give one link key.
- [x] 1.3 Add the link store with writes under the Chat lock (D3). Verify with integration tests for "Two spellings name one link", "A repeated link succeeds at the cap", "The cap stops a loop", "A live Run links after archive" (error `archived`, monitors untouched), and a test that two concurrent adds at 49 links leave exactly 50.
- [x] 1.4 Add the `link` and `unlink` tools with packaged descriptions in `apps/api/src/prompts/tools/`, classified `read_only` (D4). Verify with integration tests for "A repeated link changes nothing", "The assistant removes a link with a different spelling", "A missing link is not found", "A read-only Run links a pull request", "No group rejects the call", and "A link starts no monitor", the last with the GitHub client test double.
- [x] 1.5 Negative isolation: with no owner identity the table returns no rows, and owner B reads, inserts, and deletes no row of owner A. Verify the database half of "Another owner reads the links", "An owner fork starts with no links", "A public share shows no link records", and "A shared fork starts with no links" with integration tests.
- [x] 1.6 Add `link` and `unlink` allow groups to `apps/api/stead.config.jsonc.example` beside `monitor`, and add `docs/product/reference/tools/link.md` and `unlink.md` linked from the tools index (D4). Verify that the config loader test parses the example and `pnpm lint:markdown`.
- [x] 1.7 Add **Chat link** and **Link key** to `docs/product/glossary.md` and create `.changeset/chat-links.md`, naming the operator allow groups. Verify `pnpm lint:markdown`.
- [x] 1.8 Verify `pnpm --filter api lint`, `typecheck`, and `test:coverage`, the `chat-links` integration suite, `pnpm format:check`, and `git diff --check`.

## 2. `chat-links/owner-surface`

- [x] 2.1 Add the owner routes under `/chats/:chatId/links` (D6). Verify with integration tests for "The owner removes a link that the assistant made", "An archived Chat refuses an owner add", "A link ID from another Chat of the owner", the API half of "Another owner reads the links", and each status code in "The owner API reports each add result".
- [x] 2.2 Add the status read with its own projection, the admitted fetch session, per-alias results, and the 60-second per-Chat window (D5). Verify with tests for "No token is configured", "The read tool is not offered", "Policy denies the link URL", "Policy denies the URL that GitHub returns", "One missing pull request does not hide the others", "Two lists in one minute", "A new link gets its status at once", "A list during a rate limit wait", concurrent lists sharing one request, and expired-entry removal. Record one real response's `rateLimit { cost }` and the rename behavior (R6) in the PR body.
- [x] 2.3 Regenerate OpenAPI and the web client. Verify OpenAPI lint and a clean second regeneration.
- [x] 2.4 Replace `DemoChangesSection` and its demo chip with the real **Changes** section: rows, add control, remove control, folded count, plain-text titles, and the no-status row (requirement "The Changes section lists the links"). Verify with Storybook story tests for zero links, a link with status, and a link without status, and with the `apps/web` typecheck and tests.
- [x] 2.5 Add Chat link status and its budget use, bounded per API process, to the installation-token entry in `docs/product/threat-model.md` (design R2, R3), update the GitHub operator page under `docs/product/operator/` to say that the token also feeds Chat link status, and amend the changeset. Verify `pnpm lint:markdown`.
- [x] 2.6 Verify `pnpm --filter api lint`, `typecheck`, `test:coverage`, `pnpm --filter web lint` and `typecheck`, a focused product E2E that links a PR through the API and sees its row, `pnpm format:check`, and `git diff --check`.

## 3. `chat-links/finalize`

Create `chat-links/finalize` on top of `chat-links/owner-surface` with `$gh-stack` before
`$openspec-sync-specs` writes. Record the CI evidence on the layer 2 head as prose in the finalize
commit.

- [x] 3.1 Run `$openspec-sync-specs` for `chat-links`. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [x] 3.2 Confirm archive readiness: every task above is checked, `openspec status --change chat-links` reports all artifacts done, and the feature issue is closed by layer 2.

Archive movement follows the task above. Then publish the finalize draft, complete its
self-review, and run the review loop per [CONTRIBUTING.md](../../../../CONTRIBUTING.md).

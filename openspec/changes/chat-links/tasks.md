Track the chat-links feature issue (#TBD, filed after this draft) through
[Project tracking](../../../docs/development/project-tracking.md). Implementation waits for Leo's
approval of the published proposal revision. [#2331](https://github.com/usestead/stead/issues/2331)
depends on this change and is not closed by it.

## Delivery graph

```text
master <- chat-links/proposal
       <- chat-links/store-and-tools
       <- chat-links/owner-surface
       <- chat-links/finalize
```

| Layer | Branch                       | Parent                       | Owns                                                                                                    | Authored estimate | Closes             |
| ----- | ---------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------: | ------------------ |
| 1     | `chat-links/store-and-tools` | `chat-links/proposal`        | `chat_links` table, RLS, migration, locator parser, `link` and `unlink` tools, isolation and fork tests |            ~1,100 | none (`Refs #TBD`) |
| 2     | `chat-links/owner-surface`   | `chat-links/store-and-tools` | Owner routes, status read, OpenAPI client, the **Changes** section and its stories, operator docs       |            ~1,600 | `Closes #TBD`      |
| F     | `chat-links/finalize`        | `chat-links/owner-surface`   | Spec sync, task records, and archive                                                                    |       ~0 authored | none               |

The feature has no cutover sub-issues: it ships in one stack. The layers stay one linear stack,
because layer 2 reads the table and the parser that layer 1 adds. Each layer merges alone and
leaves `master` working:

- after layer 1, the assistant can link and unlink pull requests, and no surface shows them yet;
- after layer 2, the owner sees and manages the links, and the feature ships.

Create, publish, and rebase each layer with `$gh-stack`. Implement each layer with
`$openspec-apply-change`. Layer 1 creates `.changeset/chat-links.md`; layer 2 amends it.

## 1. `chat-links/store-and-tools`

- [ ] 1.1 Add `chat_links` to `apps/api/src/db/schema/` with forced RLS, the composite Chat foreign key with `on delete cascade`, `unique (chat_id, locator)`, and the origin and Run checks (design D1). Generate the migration. Verify that `pnpm db:generate` then reports no schema changes and that the migration applies on a fresh database.
- [ ] 1.2 Add the pull request link parser on top of `parseGithubUrl` (D2). Verify with unit tests for the scenarios "Two spellings name one link", "A pull request sub-page is refused", and "An issue URL is refused".
- [ ] 1.3 Add the `link` and `unlink` tools with packaged descriptions in `apps/api/src/prompts/tools/`, classified `read_only` (D3). Verify with integration tests for "A repeated link changes nothing", "The cap stops a loop", "The assistant removes a wrong link", "A missing link is not found", and "A read-only Run links a pull request".
- [ ] 1.4 Verify "A linked pull request merges" with a test that a link creates no `monitors` row and sends no GitHub request, using the GitHub client test double.
- [ ] 1.5 Negative isolation: with no owner identity the table returns no rows, and owner B reads and deletes no row of owner A. Verify "Another owner lists the links" at the database level and "An owner fork starts with no links" with integration tests.
- [ ] 1.6 Add **Chat link** to `docs/product/glossary.md` and create `.changeset/chat-links.md`. Verify `pnpm lint:markdown`.
- [ ] 1.7 Verify `pnpm --filter api lint`, `typecheck`, and `test:coverage`, the `chat-links` integration suite, `pnpm format:check`, and `git diff --check`.

## 2. `chat-links/owner-surface`

- [ ] 2.1 Add the owner routes under `/chats/:chatId/links` (D5). Verify with integration tests for "The owner removes a link that the assistant made", "An archived Chat refuses an add", the API half of "Another owner lists the links", "A public share shows no links", and "A shared fork starts with no links".
- [ ] 2.2 Add the status read through the GitHub module, gated by `read` admission in the `default` mode (D4). Verify with tests for "No token is configured", "Policy denies the pull request", "Policy denies the URL that GitHub returns", and "GitHub does not return the pull request", including that a denied link key sends no request. Record the measured GraphQL point cost of one list in the PR body.
- [ ] 2.3 Regenerate OpenAPI and the web client. Verify OpenAPI lint and a clean second regeneration.
- [ ] 2.4 Replace `DemoChangesSection` and its demo chip with the real **Changes** section: rows, add control, remove control, folded count, and the no-status row (requirement "The Changes section lists the links"). Verify with Storybook story tests for zero links, a link with status, and a link without status, and with the `apps/web` typecheck and tests.
- [ ] 2.5 Add Chat link status to the installation-token entry in `docs/product/threat-model.md` (design R2), update the GitHub operator page under `docs/product/operator/` to say that the token also feeds Chat link status, and amend the changeset. Verify `pnpm lint:markdown`.
- [ ] 2.6 Verify `pnpm --filter api lint`, `typecheck`, `test:coverage`, `pnpm --filter web lint` and `typecheck`, a focused product E2E that links a PR through the API and sees its row, `pnpm format:check`, and `git diff --check`.

## 3. `chat-links/finalize`

- [ ] 3.1 Confirm every task above is complete and that CI on the layer 2 head is green.
- [ ] 3.2 Run `$openspec-sync-specs` for `chat-links` from the `finalize` branch. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.

Archive movement follows the tasks above. Then publish the finalize draft, complete its
self-review, and run the review loop per [CONTRIBUTING.md](../../../CONTRIBUTING.md).

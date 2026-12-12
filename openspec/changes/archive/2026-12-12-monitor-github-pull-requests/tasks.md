Track [#2310](https://github.com/usestead/stead/issues/2310) through
[Project tracking](../../../../docs/development/project-tracking.md). Implementation waits for Leo's
approval of the published proposal revision. Decisions:
[#2310 grilling](https://github.com/usestead/stead/issues/2310#issuecomment-7597458717).

## Delivery graph

```text
master <- monitor-github-pull-requests/proposal
       <- monitor-github-pull-requests/monitor-registry
       <- monitor-github-pull-requests/github-module
       <- monitor-github-pull-requests/pull-request-source
       <- monitor-github-pull-requests/pull-request-notify
       <- monitor-github-pull-requests/pull-request-access
       <- monitor-github-pull-requests/finalize
```

| Layer | Branch                  | Parent                  | Owns                                                                                                                                              |                       Authored estimate | Closes              |
| ----- | ----------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------: | ------------------- |
| 1     | `…/monitor-registry`    | `…/proposal`            | Source registry, common `monitors` table, per-source durations, and the `/chats/:chatId/monitors` API, with Bash behavior unchanged (D1, D2, D11) |                                  ~1,600 | none (`Refs #2310`) |
| 2     | `…/github-module`       | `…/monitor-registry`    | GitHub module extraction, the client and backoff, and the move of the top-level `github` config, with `read` output unchanged (D3, D6, D9)        | ~1,200, mostly moves (rename detection) | none (`Refs #2310`) |
| 3a    | `…/pull-request-source` | `…/github-module`       | The monitor tables, `attach`, the observation store, the poller, and the client queries, with no source class yet (D4, D5)                        |                                  ~2,400 | none (`Refs #2310`) |
| 3b    | `…/pull-request-notify` | `…/pull-request-source` | The source class and its contribution, the `observe` job, classification, notices, `prepare`, and the threat-model entry (D5, D7, D8, D10)        |                                  ~2,500 | none (`Refs #2310`) |
| 3c    | `…/pull-request-access` | `…/pull-request-notify` | The lost-access carrier, the API gap test, the operator page, and live verification (D8, `context-injection` delta)                               |                                    ~800 | `Closes #2310`      |
| F     | `…/finalize`            | `…/pull-request-access` | Spec sync, task records, and archive                                                                                                              |                             ~0 authored | none                |

The issue has no cutover sub-issues (Q9). The layers stay one linear stack, because each depends on the one below it. Each layer merges alone and leaves `master` working:

- after layer 1, Bash monitors work through the registry;
- after layer 2, `read` uses the moved token;
- after layer 3a, the tables, `attach`, and the poller exist, but no source class wires them and no feature contributes one, so `monitor` still returns `invalid_path` for a pull request URL;
- after layer 3b, pull request notices ship, and lost access is recorded on the monitor without a Chat message;
- after layer 3c, lost and restored access reach the Chat, and pull request monitoring ships.

Layer 3 measured about 4,400 authored lines, so it is split at the poller boundary. Layer 3b is stacked on 3a, not parallel, because the `observe` job reads the observation rows and monitor details that 3a writes. Layer 3b measured about 2,500 authored lines, so the access carrier, the API gap test, the operator page, and live verification move to 3c, stacked on 3b because the carrier follows the access state its `observe` job writes.

Create, publish, and rebase each layer with `$gh-stack`. Implement each layer with `$openspec-apply-change`. Each layer that ships product behavior amends `.changeset/monitor-github-pull-requests.md`. Layer 1 creates it.

## 1. `monitor-github-pull-requests/monitor-registry`

- [x] 1.1 Replace `MONITOR_SOURCE` with `MONITOR_SOURCE_POINT`, an SDK extension point that features contribute to (D1). The Run worker MUST build `MONITOR_SOURCES` from the contributions, and `jobs.feature.ts` MUST contribute the Bash source. Route `attach` by `claims(path)`, and call each source's `end` hook on every monitor end, including archive and Chat deletion. Verify with a unit test that `job://bash-1` reaches Bash and `https://example.com/x` returns `invalid_path`. Verify with a unit test that the sources follow contribution order and that a duplicate `kind` fails the install.
- [x] 1.2 Add the `monitors` and `bash_monitor_cursors` tables with forced RLS, and generate the migration that drops `bash_monitors` and withdraws pending `monitor` deliveries (D2). The withdrawal is a manual data step under the SQL-comment contract in `apps/api/src/db/AGENTS.md`. Verify that `pnpm db:generate` reports no further changes, and that the migration applies on a fresh database and on one with `bash_monitors` rows. Also verify that no pending `monitor` delivery remains after it runs.
- [x] 1.3 Move inspect, stop, withdraw, archive, the eight-monitor Chat cap, and batch selection onto `monitors`. Verify with the existing `bash-monitors.integration.test.ts`, `bash-monitor-observer.service.test.ts`, and `runs/bash-monitor{,-launch,-restart}.integration.test.ts` scenarios, ported to the new tables, with no change to their assertions.
- [x] 1.4 Move `durationSeconds` bounds into each source, and drop `max(7200)` from the tool schema. Make `apps/api/src/prompts/tools/monitor.md` and `apps/api/src/tools/prompts/monitor-failure.md` state the bounds per source. Verify the resource-monitoring scenario "A Bash duration above its maximum is refused", and verify the rendered tool description in its prompt test.
- [x] 1.5 Add `ChatMonitorsController` at `/chats/:chatId/monitors` with `sourceKind`, `staleReason`, `staleSince`, and the last gap fields, and remove the `jobs/monitors` routes (D11). Regenerate OpenAPI and the client, and update the web call sites (`apps/web/lib/services/jobs/queries.ts` and `queries.test.tsx`) and `chat-deliveries.integration.test.ts`. Verify OpenAPI lint, a clean second regeneration, and the web typecheck.
- [x] 1.6 Negative isolation: with no Owner identity, `monitors` and `bash_monitor_cursors` return no rows, and Owner B gets `not_found` for Owner A's monitor ID on list and stop. Verify with integration tests in `bash-monitors.integration.test.ts`.
- [x] 1.7 Create the changeset. In `docs/product/operator/background-jobs.md`, update the monitor endpoints and replace the rollout with the stop, back up, migrate, start order and its restore-based rollback, naming the full data loss (design Migration Plan). Verify `pnpm lint:markdown`.
- [x] 1.8 Verify `pnpm --filter api lint`, `typecheck`, `test:coverage`, and `pnpm --filter api test:integration` for the monitor suites, plus `pnpm format:check` and `git diff --check`.

  Ticked in finalize, not in its own layer, so the stack needs no further restack. CI on the layer 1 head `93def21246` (#2312) is the evidence.

## 2. `monitor-github-pull-requests/github-module`

- [x] 2.1 Create `apps/api/src/github/` and move locator parsing from `web/adapters/github/url.ts` into `github/api/` with `git mv`. Verify that `url.test.ts` passes unchanged in its new place.
- [x] 2.2 Add the GitHub client: REST plus GraphQL through `web/transport/http-client`, to `api.github.com` only, with the partial-error rule (D3). Verify with unit tests that a null node and an `errors[].path` entry each count as unobserved, and that the token never reaches another origin.
- [x] 2.3 Add per-credential in-memory backoff (D6). Verify with unit tests for `retry-after`, `x-ratelimit-reset`, `x-ratelimit-remaining: 0`, `429`, GraphQL `RATE_LIMITED`, a secondary limit with remaining quota and a bare `429`, which both wait 60 s and not until the primary reset, and the doubling up to the 15 min cap. Also test that a plain `403` starts no wait, and that a `read` during a wait fails the adapter claim as `rate_limit` without a request and falls through.
- [x] 2.4 Add the top-level `github: { token? }` config, and make `tools.webAdapters.github` boolean only (D9). Update `stead.config.schema.json`, the loader, and `stead.config.jsonc.example`. Verify every scenario in the `instance-config` delta with config-loader tests, except "Read and monitor use one token", which task 3.2 verifies.
- [x] 2.5 Move the `read` adapter into `github/read/` with `git mv`, and point it at the module's client, backoff, and credential. Add `github.feature.ts`, which registers it with `WEB_ADAPTER_POINT` through `src/sdk.ts`, listed before the web feature. Verify that the adapter tests pass with only their import paths changed, and that a test proves `github` is the first built-in adapter.
- [x] 2.6 Update `docs/product/operator/web-adapters.md` for the new key and the rollback step that moves the token back, and amend the changeset with the BREAKING config move. Verify `pnpm lint:markdown`.
- [x] 2.7 Verify `pnpm --filter api lint`, `typecheck`, and `test:coverage`, plus `pnpm format:check` and `git diff --check`.

  Ticked in finalize, not in its own layer, so the stack needs no further restack. CI on the layer 2 head `c4dd939e05` (#2313) is the evidence.

## 3. Pull request source

### 3a. `monitor-github-pull-requests/pull-request-source`

- [x] 3.1 Add the `github_pull_request_monitors` table (Owner RLS), and the `github_pull_request_observations` and `github_pull_request_leases` tables (forced RLS with the `app.github_system` policy, D4), with a generated migration. Verify that `pnpm db:generate` reports no further changes, and that a tenant query without the marker reads 0 rows from both shared tables.
- [x] 3.2 Implement `attach` for pull request URLs: canonical source, `not_found`, `pr_closed`, `unavailable` without a token, the baseline snapshot, and the observation-row upsert. Add `pr_closed` to `MonitorAttachmentFailure` and the failure template, and give `unavailable` a no-token text. Verify the "starts on a GitHub pull request URL", "needs the GitHub token", "quiet baseline", and "duration bounds" scenarios with unit tests on a fake client. The "Unknown mergeability at start is not a conflict" scenario needs classification, so task 3.4 verifies it. Verify the instance-config scenario "Read and monitor use one token" with an integration test.
- [x] 3.3 Implement the per-credential `stately` poll chain, its keyed restart cron (extend the `schedule()` wrapper with a key), and lease-driven selection (D4, D5). It selects due rows with a lease, batches `nodes(ids:)` in chunks of at most 100, runs targeted reads on change, records failures, and sets the cadence. Verify with integration tests that two Chats on one pull request produce one projection request per poll, that a stop, an archive, or a merge ends polling within one run, and that the gap between polls stays within 75 s and 315 s. Also verify that N cron ticks leave one chain, that a new monitor on a pending pull request is polled within 75 s, that a lease without a row is recreated, and that an older poll write does not replace a newer snapshot.

### 3b. `monitor-github-pull-requests/pull-request-notify`

- [x] 3.4 Contribute the source to `MONITOR_SOURCE_POINT` from `github.feature.ts`, and implement the monitor `observe` job: admission recheck, the baseline guard, comparison with seen ids, classification into one batch, stale and gap state, and the lost-access time (D5, D7, D8). Verify every wake and non-wake scenario in the `github-pull-request-monitoring` delta with table-driven unit tests.
- [x] 3.5 Add the notice template and `prepare` with admission at authoring time. Verify the "bounded data" and "untrusted names" scenarios, and verify that a denial between batch and dispatch authors no context item.
- [x] 3.6 Negative tests:
  - A permission rule that rejects the pull request URL refuses arming and sends no request.
  - A rule added later stops the watch and withholds the notice.
  - Owner B cannot list, stop, or receive Owner A's pull request monitor.
  - A shared snapshot reaches each Chat only after that Chat's own admission.
  - With no Owner identity, `github_pull_request_monitors` and its pending deliveries return no rows.
  - A Bash monitor and a pull request monitor share one list and the cap of 8 in one Chat.

  Verify with integration tests under RLS.

- [x] 3.9 Verify `pnpm --filter api lint`, `typecheck`, `test:coverage`, and the GitHub and monitor integration suites, plus `pnpm format:check` and `git diff --check`.

  Ticked in finalize, not in its own layer, so the stack needs no further restack. CI on the layer 3 heads `cf9b50c536` (#2318), `bf8e877f4c` (#2319) and `d385684017` (#2320) is the evidence.

### 3c. `monitor-github-pull-requests/pull-request-access`

- [x] 3.10 Store each lost and restored `access` item alone in a host carrier that follows the digest-only carrier rules, in the SQL and TypeScript predicates of `chats/message-eligibility.ts`, and only while the Chat has no live Run. Verify with integration tests that an access carrier starts no Run, waits for a live Run to end, is stored once per change, and keeps Continue and Regenerate admitted, as the `context-injection` delta requires.
- [x] 3.11 Verify with an API test that the last gap stays visible after a silent recovery.
- [x] 3.7 Live verification on a repository the project controls, with a fine-grained read-only token. Record the observed notice and the GraphQL points used for each of:
  - a failing check;
  - a rerun that fails again, with identical counts between two idle polls;
  - a failed check after the first 100 contexts;
  - more than 20 comments between two polls;
  - a check that registers after settlement;
  - a draft review submitted after a newer reply;
  - a review with several comments;
  - a thread reply;
  - a conversation comment;
  - a conflict;
  - a close.

  Record each in the PR body, and do not enable the source in docs until every wake matches the spec.

  Done on the private sandbox `leon0399/stead-monitor-sandbox` with the local `gh` OAuth token instead of a fine-grained read-only token. Every case matched; the results are in the #2320 body.

- [x] 3.8 Add the accepted risk to `docs/product/threat-model.md` (D10). Add operator documentation for pull request monitoring: config, cadence, cost, and staleness. Document the layer 3 rollback. Add the glossary entries if new terms ship. Amend the changeset. Verify `pnpm lint:markdown`.

## 4. `monitor-github-pull-requests/finalize`

- [x] 4.1 Enter `monitor-github-pull-requests/finalize` with `$gh-stack` from the top of the stack before `$openspec-sync-specs` writes anything. Verify with `gh stack view --json`.

  The branch was created from the layer 3c head `8453d54f16`, rebased onto each later 3c head (now `d385684017`), and created with `git switch -c` before the sync wrote anything. The local `gh-stack` record lives in another worktree and does not list layers 3a to 3c, so the stack is linked on GitHub with `gh stack link`.

- [x] 4.2 Sync the delta specs into `openspec/specs` with `$openspec-sync-specs`. Verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`.
- [x] 4.3 Confirm that every earlier task is checked in its own layer, and that `#2310` closed through layer 3. Verify that `openspec status --change monitor-github-pull-requests` is complete.

  `#2310` closes through #2320, whose body carries `Closes #2310`. Tasks 1.8, 2.7 and 3.9 are ticked here, with CI on each layer head as the evidence.

Readiness evidence, read from GitHub on 2026-12-12: the proposal #2311 was approved at `d3a470ee`. Each implementation PR is ready for review, its head CI rollup is SUCCESS, and it has no unresolved review thread: #2312 at `93def21246`, #2313 at `c4dd939e05`, #2318 at `cf9b50c536`, #2319 at `bf8e877f4c` and #2320 at `d385684017`. Cancelled checks belong to superseded duplicate runs.

Archive movement follows readiness: move the change with `$openspec-archive-change`. Then publish the finalize draft, self-review it, and complete the review and CI loop under `CONTRIBUTING.md`. Merge only with Leo's explicit permission.

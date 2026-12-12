## Context

For motivation and scope, see proposal.md.

The common monitor seam on `master` (4aec0339) works as follows:

- `apps/api/src/runs/monitor-source.ts` defines `MonitorSource` and binds `MONITOR_SOURCE` to `BashMonitorSource` only (`run-worker.module.ts:142`).
- Three services use the token for different methods: `MonitorRunService` uses `attach` and `batches`, `ChatsService` uses `archive`, and `ChatDeliveriesService` uses `withdraw`.
- Lifecycle state lives in `bash_monitors`. That table has the job foreign key, the byte cursors, the batch identity, and the eligibility time, under the `bash_monitors_owner` RLS policy.
- The Chat wake allowance lives in `bash_monitor_wakes`.
- Inspect and stop sit under the Bash jobs controller at `/chats/:chatId/jobs/monitors`.
- The `monitor` tool schema hard-codes `durationSeconds` `max(7200)`.

The GitHub web adapter (`apps/api/src/web/adapters/github/` before this change) parses URLs in `url.ts` and makes REST calls through the web-read `io.fetch`. It reads its token from `tools.webAdapters.github.token` (`instance-config/loader/web-adapters.ts`). It has no GraphQL, no ETag handling, and no backoff.

Measured inputs come from the #2309 study and the probes recorded on [#2310](https://github.com/usestead/stead/issues/2310#issuecomment-7597458717):

- The projection in D5 costs 1 GraphQL point for 25 pull requests and 2 points for 100.
- One targeted read costs 1 point.
- The rollup turns `FAILURE` while other checks still run.
- A thread reply is a review with one comment.

## Goals / Non-Goals

**Goals:**

- One lifecycle store for all monitor sources: Bash keeps its behavior, and GitHub adds a source.
- Polling cost grows with the number of distinct pull requests and credentials, not with the number of watches.
- The extracted GitHub module has the seams that Owner Credentials (#2273) and code search (#2276) will use. Neither is built now.

**Non-Goals:**

- Webhooks, Enterprise hosts, and ETag-based REST polling: GraphQL makes the conditional pull request read unnecessary.
- A shared forge interface. GitLab and Forgejo get one only when a second forge exists.
- New retry, metric, or cache layers beyond the in-memory backoff.

## Decisions

### D1. Source registry replaces the single `MONITOR_SOURCE`

A feature MUST register its source with `contribute(MONITOR_SOURCE_POINT, { kind, provider })` in its `*.feature.ts`. `provider` is the Nest class of the source. The point MUST reject a duplicate `kind` at install.

The Run worker MUST build `MONITOR_SOURCES` from the installed contributions, in contribution order, with `ModuleRef.create`. Core code MUST NOT name or import a source class. The first source that claims a path wins, so contribution order is claim order.

Each source has a `kind`, `claims(path): boolean`, `attach`, and `prepare` for its own batches. `monitor` takes the first source that claims the path and returns `invalid_path` when no source claims it.

These operations work on the common table (D2) and stay out of the sources:

- inspect;
- stop;
- withdraw;
- archive;
- the Chat cap;
- the wake allowance;
- batch selection.

The registry is a plain array that the SDK point fills. Alternative: a `MONITOR_SOURCES` list that the Run worker module names by hand. That makes core name every source, so the SDK point replaces it. Alternative: one `MonitorSource` per locator scheme behind a router. That is one more layer with nothing to gain.

### D2. Common `monitors` table plus per-source detail

`monitors` holds the lifecycle columns:

- `id`, `owner_user_id`, `chat_id`;
- `source_kind` (`bash` or `github_pull_request`) and `source`, the canonical locator text;
- `state`, `created_at`, `expires_at`, `observed_at`, `observe_at`;
- `stale_reason`, `stale_since`;
- `batch_id`, `eligible_at`.

It has forced RLS on `owner_user_id`. A partial unique index allows one active `(chat_id, source_kind, source_key)`, where `source_key` is the job id or the pull request node id, so a rename cannot create a second monitor.

The detail tables reference `monitors(id, chat_id, owner_user_id)` with the same RLS policy:

- `bash_monitor_cursors` holds the job id, byte cursors, and truncation flags, which move out of `bash_monitors`.
- `github_pull_request_monitors` holds the pull request node id, a `credential_key`, the baseline time, the last disclosed snapshot, the seen review and comment ids, the per-head CI state (D5), `access_lost_at`, and the last gap.

`bash_monitor_wakes` keeps its SQL name and becomes source-neutral in code, because it already counts per Chat.

**Migration.** Monitors last at most 2 h and the product has not launched, so no rows are kept. The migration withdraws pending deliveries with producer `monitor`, drops `bash_monitors`, and creates the new tables. It withdraws rather than deletes because a delivery assigned to a wake Run is what marks that Run as monitor-only; a surviving wake Run then still completes without a model request, and a job notice still does not attach to it. The withdrawal is a manual data step under the SQL-comment contract in `apps/api/src/db/AGENTS.md`, and it must run in a lane that forced RLS does not hide. This follows the repository's pre-launch rule against preservation backfills. An active Bash monitor at deploy time ends, and its job still settles normally.

Alternative: a sibling `github_pull_request_monitors` that copies every lifecycle column. Leo rejected it in Q6.

### D3. Built-in GitHub module

The module lives in `apps/api/src/github/` and is one feature, `github` (`github.feature.ts`). It owns locator parsing (`api/url.ts`, moved from `web/adapters/github/url.ts`), the API client (`api/client.ts`), backoff (D6), and credential selection. It also owns the `read` adapter (`read/`), which keeps its rendering, so `read` output stays the same. The monitor source lives in the same module.

The feature MUST contribute the adapter to `WEB_ADAPTER_POINT` through `src/sdk.ts`. The web module MUST NOT import the adapter. The adapter takes the contract helpers from `web/web-adapter-kit.ts`, because `src/sdk.ts` exports only what a contribution needs.

Match order is behavior. `features.ts` MUST list `githubFeature` before `webFeature`, so `github` stays the first built-in adapter. A test MUST prove the order.

The client sends REST and GraphQL calls through the existing `web/transport/http-client` with address pinning, to `api.github.com` only. GraphQL partial errors follow the study's rule: a node is observed only when it is non-null and no `errors[].path` names it.

`credential_key` is `installation` today. With #2273 it becomes the Owner Credential id, so the poller, the snapshot key, and backoff already have a credential dimension.

### D4. Shared observation store and the poller

The shared store has two tables with no Owner column (Q7):

- `github_pull_request_observations`, keyed by `(credential_key, pr_node_id)`, holds the canonical URL, the last snapshot as JSON with the review and comment items (id, author, URL, and time) of the last 24 hours, and at least the newest 20, `observed_at`, `next_poll_at`, and the last failure as a reason plus `since`.
- `github_pull_request_leases`, keyed by `monitor_id`, holds `(credential_key, pr_node_id)` and the monitor's `expires_at`.

Both tables keep enabled and forced RLS with one system-lane policy, as `stored_credentials_system` uses `app.credential_system`. Only the GitHub module sets the transaction-local `app.github_system` marker. A tenant query without the marker reads 0 rows, and #2273 can add an Owner policy later. The rows show which pull requests are monitored and until when, but not by whom.

**Arming.** Arming runs in the tenant transaction:

1. It reads the pull request once with GraphQL, with the projection, the CI contexts, and the activity window. That request gives the canonical URL, the node id, and the baseline.
2. It creates the RLS monitor rows from that baseline. The failed checks of the head are reported failures. The current CI state is reported settlement when CI is settled. The baseline time filters activity (D5).
3. In the system lane, it inserts the lease and inserts the observation row when none exists. An existing row is shared with other monitors and can hold items they have not disclosed, so attach never replaces it. Every poller write to that row is monotonic: it applies only when its `observed_at` is newer.
4. It schedules the monitor's `observe` job, as the Bash observer does, and sends the credential's poll job.

Step 1 runs before the tenant transaction, as the Bash source reads the Machine daemon before it does. A transaction that took the Chat lock would otherwise hold it across a GitHub request of up to 30 s. The transaction of steps 2 to 4 takes the Chat lock and rechecks the Chat cap and the duplicate monitor for the node id, so two concurrent starts for one pull request still return one monitor.

**Poll job.** Each `credential_key` has one poll chain: a pg-boss `stately` queue with `singletonKey = credential_key`, which holds at most one queued and one active job per key. A pg-boss cron runs every minute and sends the same key, so a broken chain restarts and a parked successor is never duplicated. The queue `schedule()` wrapper gains a key option for this. Each run:

1. Selects the due leases (unexpired, with `next_poll_at` due or no observation row) and their `OPEN` or missing rows.
2. Calls `nodes(ids:)` by node id in chunks of at most 100, so a missing row is recreated.
3. Runs the targeted reads (D5) only for the pull requests whose projection changed.
4. Writes the snapshots and failures monotonically and sets `next_poll_at` from D5's cadence.
5. Deletes expired leases, then the rows that have no lease. A row that a new lease needs is recreated by the next run.
6. Sends its successor with `startAfter` at the earliest of the next due time and 60 s from now, but not before the credential's `blockedUntil`.

Because a successor never waits more than 60 s, a newly armed pull request is polled on time without replacing the parked job. During a credential wait (D6), the run records the reason `rate_limit` on the due rows and sends no request.

**Fan-out.** Each monitor's `observe` job runs under `runAs(owner)` and reschedules itself at half the current cadence, so it never schedules into the past. Each run:

1. It rechecks admission (D7). A denial stops the monitor and deletes its lease.
2. It reads the observation row and ignores it when `observed_at` is not after the monitor's own baseline.
3. It compares the snapshot with its last disclosed snapshot and its seen ids, and classifies the changes (D5) into its single pending batch.
4. It copies a failure on the row to the monitor's stale state.

Every end of a monitor deletes its lease in the same transaction: stop, settlement, denial, expiry, archive, and Chat deletion. D1 gives each source an `end` hook that the common lifecycle calls. The poll job stops polling a pull request within one run of its last lease. The time from observation to disclosure is at most half a cadence.

Alternative: per-monitor rows only, with a batched queue that carries `{owner, monitor, node id}`. Leo chose the shared store.

### D5. Projection, targeted reads, and classification

The projection and its measured cost are recorded on [#2310](https://github.com/usestead/stead/issues/2310#issuecomment-7597458717). It also selects `url`, so a rename or transfer updates the canonical source. The aliased follow-ups run only when the projection changes:

- **CI** when the rollup changes to `FAILURE` or `ERROR`, when pending reaches 0, or when the suite stamp changes: `contexts(first: 100)` with the id, the name, the conclusion, and the details URL of check runs and status contexts. The read pages until it has every context, because the failed one can be after the first 100. The 10-check notice limit applies only to display.
- **Activity** when a review or comment count changes, or when the pull request `updatedAt` changes: `reviews(last: 20, states: non-PENDING)` and `comments(last: 20)` with `databaseId`, author, URL, and `submittedAt`/`createdAt`. The read pages backward until it reaches an item older than the previous observation. The snapshot keeps every item of the last 24 hours, so a monitor sees a burst of more than 20 items in full. Its `observe` job runs at least every 150 s, well inside that window.

Each monitor stores the ids that it has seen. The notice lists at most 10 items and counts the rest from the full set of new items.

Pending is the sum of the check-run counts for `QUEUED`, `IN_PROGRESS`, `PENDING`, and `WAITING`, plus the status-context counts for `PENDING` and `EXPECTED`. Contexts is the total of check runs and status contexts.

Each monitor keeps, per head, the ids of the failed checks it reported, whether a failure notice was sent since the last settlement, and the CI signature it reported at settlement. The signature is the rollup, the counts by state, and the suite stamp. The suite stamp is the latest `updatedAt` of the head commit's check suites, read by the projection through `commits(last: 1)`. A rerun updates its suite, so a rerun that fails again with identical counts still changes the stamp. The live checks in tasks.md confirm this.

| Change               | Rule                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| First failure        | a failed check id not in the reported set, and no failure notice since the last settlement; all failed ids join the set       |
| Settle               | contexts > 0, pending is 0, and the signature differs from the reported settlement of this head                               |
| Rerun                | a reported settlement on this head, and pending > 0 or a changed signature: clears the settlement and the failure-notice flag |
| Head change          | no notice; the per-head state starts empty                                                                                    |
| Review or reply      | an unseen review id submitted after the baseline time                                                                         |
| Conversation comment | an unseen comment id created after the baseline time                                                                          |
| Conflict             | `mergeable` becomes `CONFLICTING`; `UNKNOWN` keeps the previous value, and the first known value is the baseline              |
| Merge or close       | `state` is no longer `OPEN`; the notice is followed by settlement                                                             |

A pending check before settlement clears nothing, so one failing check among 14 running checks wakes once. A rerun of one of two failed checks cannot repeat the other: its id is already reported. A rerun that completes between two polls changes the signature, so the same observation applies Rerun, then First failure and Settle. A check that registers late after settlement is also a rerun.

The CI read runs when the rollup is failing and the counts change, or when pending reaches 0, and it returns check ids. The baseline-time filter keeps old items quiet: a deletion that slides an older item into the window does not count as new, and a draft submitted late still counts.

A GraphQL error whose path names a nested field, such as `statusCheckRollup`, keeps that field's previous value and records the failure reason `partial`. An error that names the node, or a null node, is lost access when its type is `NOT_FOUND` or `FORBIDDEN`. Any other error is a transient failure.

**Cadence.** The cadence is 60 s while pending > 0 or within 10 minutes of any projection change, and 300 s otherwise. The spec allows 15 s of queue delay (75 s and 315 s). At 25 monitored pull requests on one credential, the estimate is 60 to 80 points per hour while active and 12 per hour while idle. #2268's ceiling was 180.

### D6. Backoff in memory, per process and credential

A rate limit sets `blockedUntil` for that credential. A rate limit is a `429` answer, or a `403` answer with `retry-after`, with `x-ratelimit-remaining: 0`, or with a secondary-limit message, or a GraphQL `RATE_LIMITED` error. GitHub sends `x-ratelimit-reset` on every answer, so a plain `403` is a permission refusal and starts no wait. The wait lasts until `retry-after`. Without it, a primary limit (`x-ratelimit-remaining: 0`) waits until `x-ratelimit-reset`. Any other rate limit, including a secondary limit with remaining quota or a bare `429`, waits 60 s, doubled on each repeat up to 15 min, as GitHub's guidance requires at least one minute. A `401` records the failure reason `credential`.

The poll job and the web adapter both check `blockedUntil` before every request. During a wait, the `github` adapter claim fails as `rate_limit` without a request. `read` then continues with the next adapter and the generic ladder, as `native-file-tools` already requires.

Each process learns its own limit, which wastes at most one request per process per reset (#2269). The spec states this allowance. There is no budget share or cap. Leo accepted that monitoring can exhaust the token's pool (#2268).

### D7. Admission

`allowsGithubMonitorSource(context, url)` mirrors `allowsBashMonitorSource`. It uses a standing context in `default` mode, requires `admitPermission` for `monitor`, and requires `admitDerivedCall` for `read` of the URL. It runs at these points:

- at arming, for the supplied URL before any GitHub request, and for the canonical URL before the monitor starts;
- in every `observe` job, for the current canonical URL;
- at `prepare`, when the Run authors the context item.

A denial stops the monitor, deletes its lease, and withdraws the pending batch. Lost access (D5) sets `access_lost_at`, stores one `access` item, keeps the pending batch, and keeps the monitor at the idle cadence.

### D8. Notices and host messages

The notice body is a packaged template with an overridable description, as Bash progress uses. It lists:

- the changes in table order and their authors;
- at most 10 failed checks with their conclusions, and at most 10 reviews and comments, each with a count of the rest;
- the pull request URL, the head, and the observation age;
- a gap line when the monitor has an unreported gap, which says that changes in the gap can be missing.

It contains no comment or review text. Check, author, and branch names pass the same delimiter neutralization as Bash excerpts, and each is cut to 100 characters. The monitor keeps its last gap (`gap_reason`, `gap_start`, `gap_end`) after recovery for the inspect view.

Lost-access and restored changes are `access` items of the `monitor` producer. Each sits alone in a host carrier that follows the digest-only carrier rules (the `context-injection` delta). The `observe` job stores a carrier only while the Chat has no live Run. During a live Run it keeps the change on the monitor and stores the carrier after the Run ends.

### D9. Configuration

The top-level `github: { token? }` is resolved through the existing secret interpolation and redaction. `tools.webAdapters.github` accepts only booleans. The old settings object fails startup with an error that names `github.token`.

The monitor source works when the web adapter switch is `false`, because that switch gates only `read` rendering. Without a token, public pull requests work through the shared IP budget of 60 REST requests per hour, while GraphQL needs a token. A `monitor` call without a token therefore returns `unavailable` (spec: "A pull request monitor needs the GitHub token").

### D10. Threat model entry

One accepted risk covers `read`, `monitor`, and future `search`. An installation GitHub token makes what it reads available to every Owner. The shared observation store holds those facts without an Owner column, behind a system-lane RLS policy. The risk is accepted for single-Owner installations, and Owner Credentials (#2273) close it. Code search (#2276) cites this entry.

### D11. API move

`GET` and `DELETE` move from `/chats/:chatId/jobs/monitors[/:monitorId]` to a `ChatMonitorsController` at `/chats/:chatId/monitors`. Each item adds `sourceKind`, `staleReason`, `staleSince`, and the last gap (`gapReason`, `gapStart`, `gapEnd`), which stays after recovery. The generated client and the web Session details call sites update in the same layer, with no alias.

## Risks / Trade-offs

- [A reply burst spans two polls] → The batch extends while it waits, and the Chat wake limit makes a second wake at most one minute later. The 16-reply burst on #2235 covered 41 s.
- [Rerun, reply, and resolve detection is unobserved live] → Layer 3 verifies each wake on a repository that the project controls before the source is enabled.
- [Monitoring exhausts the shared per-user pool] → Leo accepted this. Backoff keeps the poller under the limit.
- [Two tables without an Owner column next to tenant data] → Forced RLS admits only the GitHub module's system lane, and a negative test proves that a tenant reads 0 rows. D10 records the risk. #2273 adds an Owner policy.
- [An `EXPECTED` status context that never reports] → The pull request keeps the 60 s cadence until the monitor expires. The monitor bounds the cost to 7 days.
- [A denial between two `observe` runs] → The poll job can observe once more. It discloses nothing, because disclosure needs admission.
- [GitHub computes `mergeable` lazily] → `UNKNOWN` keeps the previous value. A conflict can arrive one poll late.
- [The rollup includes optional checks] → Notices report the aggregate only, never readiness to merge.

## Migration Plan

- **Layer 1.** The migration drops `bash_monitors`, creates `monitors` and `bash_monitor_cursors`, and withdraws pending `monitor` deliveries. It is a revision boundary: an old worker that settles a Bash job writes to `bash_monitors`. Stop every old API and worker process, apply the migration, then start the new revision. The migrator runs forward only, so rollback is a restore of the database backup taken just before the migration, then a start of the old revision. The restore loses every write after the backup: new Chats, new messages and Runs in existing Chats, and any other owner data. Prefer a forward fix when the new revision is merely faulty. `docs/product/operator/background-jobs.md` gets this order.
- **Layer 2.** Operators move `tools.webAdapters.github.token` to `github.token`. Startup fails with that instruction until they do. A rollback to an earlier release must move the token back, because the earlier schema rejects the top-level `github` key.
- **Layer 3.** The migration adds `github_pull_request_monitors`, `github_pull_request_observations`, and `github_pull_request_leases`, and the poll cron starts with the worker. The migration is additive, but the earlier migrator rejects its ledger entry, so a code revert alone cannot start. Rollback uses the layer 1 procedure: stop, restore the pre-migration backup with the same data loss, then start the old revision. A forward fix that disables the source is preferred.

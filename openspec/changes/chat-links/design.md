## Context

See [proposal.md](proposal.md) for the motivation. The existing pieces this change builds on:

- `apps/api/src/db/schema/monitors.ts` is the nearest Chat-owned table: `owner_user_id` plus a
  composite foreign key `(chat_id, owner_user_id) → chats(id, owner_user_id)` with
  `on delete cascade`, under forced RLS.
- `apps/api/src/github/api/url.ts` `parseGithubUrl` parses public GitHub locators from the
  pathname only, so a query and a fragment never reach it. Its thread path accepts numbers up to
  ten digits and does not check reserved owners; GitHub answers such an owner with not found.
- `apps/api/src/github/pull-request/queries.ts` reads pull requests with the installation token.
  Its `PROJECTION` serves monitoring and has no title or line counts.
- `apps/api/src/github/pull-request/source.ts` judges a URL outside a Run: it builds a context per
  Chat scope and calls the `read` admission with no Run and no recorded decision.
- `apps/api/src/runs/monitor-store.ts` `lockChat` locks the Chat row and refuses an archived Chat
  inside the tool transaction. `monitor` relies on it, because archive does not stop a live Run.
- `apps/api/src/tools/monitor.ts` declares `classification: 'read_only'` although it writes a
  Chat-owned row.
- A tool with no permission group is rejected with `no_allow`; `monitor` works on a stock install
  only because `apps/api/stead.config.jsonc.example` ships `"monitor": { "allow": true }`.
- The **Changes** section is `DemoChangesSection` in
  `apps/web/app/(app)/(chat)/components/session-details/demo-sections.tsx`.

## Goals / Non-Goals

**Goals:** one durable store that the explicit tools, the owner, and later
[#2331](https://github.com/usestead/stead/issues/2331) detection all write; a status display that
needs no new GitHub credential path and cannot drain the token that monitors share.

**Non-Goals:** a polymorphic "associated resource" store for Chats, repositories, jobs, or files.
Those derive from existing rows (`chat_jobs`, `monitors`, `checkouts`, `worktree_leases`, native
attempt records) and gain nothing from a second copy.

## Decisions

### D1. One table keyed by link key, not by GitHub node id

```text
chat_links(
  id uuid pk,
  owner_user_id text not null,
  chat_id uuid not null,
  url text not null,              -- the first added spelling, without query or fragment
  link_key text not null,         -- url with lowercase owner and repository
  origin text not null,           -- 'tool' | 'owner'; #2331 adds 'detected'
  run_id uuid null,               -- set when origin = 'tool'
  created_at timestamptz not null default now(),
  fk (chat_id, owner_user_id) -> chats(id, owner_user_id) on delete cascade,
  unique (chat_id, link_key),
  check (origin in ('tool','owner')),
  check ((origin = 'tool') = (run_id is not null))
)
```

The key is computed from the URL alone, so `link` works without a token and sends no request.
**Alternative:** key on the pull request node id, as `monitors.source_key` does. Rejected: it
needs a GitHub read at link time, so linking fails without a token or during a rate-limit wait,
and the store would then depend on GitHub availability for a purely local fact.
**Cost:** a repository rename or transfer gives a new link key, so the old and new URLs can exist
as two links. The owner removes one. A rename is rare enough that a merge step is not worth its
code.

The row keeps the supplied `url` as well as the key, because `read` matches web locators with a
case-sensitive path (`tool-call-permissions`). Admission therefore judges the spelling the model or
owner gave, as `attach.ts` judges the supplied URL, and not a lowercase form that a reject clause
written in the real case would miss.

"Link key" is deliberately not "canonical URL": `github-pull-request-monitoring` uses that name for
the URL GitHub returns. A later join between a link and a monitor on the same PR resolves the link
through GitHub and compares node ids, not text. The column is not called `locator`, because the
glossary's Locator is the tool argument, not a stored key.

`run_id` is a plain value with no foreign key, as copied assistant messages keep their Run id. It
is provenance only. #2331's `detected` origin relaxes the `origin`/`run_id` check in its own
migration.

### D2. Text columns, PR-only admission

The columns are text so that a later change admits issues or URLs by widening the parser, with no
new table. Only the parser decides admission now. It wraps `parseGithubUrl`, accepts only the
`pull` thread kind, and caps the number at 2147483647 (GraphQL `Int`), so one bad row cannot
fail the batched status query. The table carries no `kind` column: the URL's form is the kind.

### D3. Writes run under the Chat lock

Every add and remove, from a tool or the owner, locks the Chat row first, refuses an archived Chat,
then inserts with `on conflict (chat_id, link_key) do nothing`. A conflict returns the existing
row. Only a real insert checks the count, so a repeated link succeeds at the cap, and the lock makes
the count exact under concurrent adds. This is the `monitor-store` pattern; a live Run that outlasts
an archive therefore gets `archived` from the tool.

### D4. Tools are `link` and `unlink`, classified `read_only`

Names follow `monitor({ path })`. The classification follows the `monitor` precedent: the call
changes only a Chat-owned record and no file, process, or external system. A `read-only` Run
therefore admits them. **Alternative:** `write_low_risk`. Rejected: it would block bookkeeping in
`read-only` while `monitor`, which persists more state and polls GitHub, stays admitted. The
example configuration ships `"link": { "allow": true }` and `"unlink": { "allow": true }` beside
`monitor`; an existing installation adds them or the tools return `no_allow`.

### D5. Status is a bounded, admitted read

`GET /chats/:chatId/links` loads the rows, then builds a context for the Chat scope as
`source.ts` does, with no Run, and asks the `read` admission in the `default` mode for each stored
`url`. Only the `read` group decides; the `monitor` group plays no part. Admitted links go to
GitHub through a fetch session built with `createAddressAdmission` in `default` mode, as
`attach.ts` builds it, in one GraphQL query with one aliased
`repository(owner:, name:) { pullRequest(number:) { … } }` field per link. The field uses a new
status projection: `url title number state isDraft additions deletions` and the head commit's
`statusCheckRollup { state }` with the check counts by state. It omits the monitor's
`checkSuites`, reviews, and comments.

After the read the route asks `read` again for the URL GitHub returns and drops the status on a
denial. Each alias is judged alone: a null alias or an alias with an error path has no status,
and the other aliases keep theirs. These list-time decisions are not recorded, as the poller's are
not, because no Run exists to own them.

The result is kept in process memory per Chat for 60 seconds, and a list inside that window
returns it without a request. During the credential's rate-limit wait the route sends nothing. This
bounds one Chat to one request a minute regardless of client refetches. **Alternative:** a stored
status column refreshed by the monitor poller. Rejected: most links have no monitor, and a stored
cache needs a refresh job. **Alternative:** no cache. Rejected: the web refetches on live updates,
and one owner could exhaust the installation budget that every owner's monitors share, which the
monitoring spec forbids rationing.

The point cost of the aliased query is unmeasured; layer 2 records one real response's
`rateLimit { cost }`.

### D6. Owner routes

`GET /chats/:chatId/links`, `POST /chats/:chatId/links { url }`, and
`DELETE /chats/:chatId/links/:linkId`. They run as the owner under RLS, so another owner's Chat
returns the same `404` as a missing Chat. `DELETE` matches both `chat_id` and `id`, so a link of
another Chat of the same owner returns `404` and cannot bypass the archive check. Status codes are
in the spec requirement "The owner API reports each add result".

### D7. Forks and shares

`fork-copy.ts` and `fork-writer.ts` copy Chat and message rows only, so the owner fork needs no
change. Public share and shared-fork reads have their own projections, which this change does not
touch. Layer 1 tests all three paths, because the table ships there.

## Risks / Trade-offs

- **[R1] A model-chosen URL becomes a clickable row in the owner's UI.** → Only the
  `github.com/<owner>/<repo>/pull/<n>` form is admitted, and the link opens with
  `rel="noopener noreferrer"`. No free-form label is stored. A prompt-injected Run, also in
  `read-only`, can add or remove links, including links the owner added. The owner sees and
  corrects them; a link authorizes nothing.
- **[R2] The installation token makes PR status visible to every owner who links it.** → This is
  the accepted risk that `github-pull-request-monitoring` already added to the threat model. The
  status read uses the same `read` admission, but it is a new disclosure path, so layer 2 adds it
  to that entry. The PR title is attacker-controlled text: the web renders it as plain text, and it
  never enters model context.
- **[R3] Status reads drain the shared GitHub budget.** → D5's per-Chat window and the rate-limit
  wait bound it to one request per Chat per minute. Many open Chats still add up; layer 2 adds this
  to the threat-model entry.
- **[R4] Cross-owner leak through the new table.** → Forced RLS plus the composite foreign key;
  the negative isolation test covers API and direct database reads.
- **[R5] Peer executors cannot call `link`.** → Accepted for this change. Detection in
  [#2331](https://github.com/usestead/stead/issues/2331) is the path for them.
- **[R6] Unverified: whether `repository(owner:, name:)` follows a rename.** If it does not, an old
  link shows no status, which the spec already allows. Layer 2 records the observed behavior.

## Migration Plan

One additive migration creates `chat_links` with its RLS policies. No backfill. Rollback is a
drop of the table; no other table references it.

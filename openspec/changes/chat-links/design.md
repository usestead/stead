## Context

See [proposal.md](proposal.md) for the motivation. The existing pieces this change builds on:

- `apps/api/src/db/schema/monitors.ts` is the nearest Chat-owned table: `owner_user_id` plus a
  composite foreign key `(chat_id, owner_user_id) → chats(id, owner_user_id)` with
  `on delete cascade`, under forced RLS.
- `apps/api/src/github/api/url.ts` `parseGithubUrl` already parses public GitHub locators,
  including the pull request thread path, and rejects reserved owners and non-default ports.
- `apps/api/src/github/pull-request/queries.ts` reads pull requests by node id in batches with
  the installation token; `admission.ts` applies `read` policy to a canonical URL.
- `apps/api/src/tools/monitor.ts` declares `classification: 'read_only'` although it writes a
  Chat-owned row. That is the precedent for Stead-internal bookkeeping tools.
- The **Changes** section is `DemoChangesSection` in
  `apps/web/app/(app)/(chat)/components/session-details/demo-sections.tsx`.

## Goals / Non-Goals

**Goals:** one durable store that the explicit tools, the owner, and later
[#2331](https://github.com/usestead/stead/issues/2331) detection all write; a status display that
needs no new GitHub credential path.

**Non-Goals:** a polymorphic "associated resource" store for Chats, repositories, jobs, or files.
Those derive from existing rows (`chat_jobs`, `monitors`, `checkouts`, `worktree_leases`, native
attempt records) and gain nothing from a second copy.

## Decisions

### D1. One table keyed by canonical locator, not by GitHub node id

```text
chat_links(
  id uuid pk,
  owner_user_id text not null,
  chat_id uuid not null,
  locator text not null,          -- canonical, lowercase owner/repo
  origin text not null,           -- 'tool' | 'owner'; #2331 adds 'detected'
  run_id uuid null,               -- set when origin = 'tool'
  created_at timestamptz not null default now(),
  fk (chat_id, owner_user_id) -> chats(id, owner_user_id) on delete cascade,
  unique (chat_id, locator),
  check (origin in ('tool','owner')),
  check ((origin = 'tool') = (run_id is not null))
)
```

The key is computed from the URL alone, so `link` works without a token and sends no request.
**Alternative:** key on the pull request node id, as `monitors.source_key` does. Rejected: it
needs a GitHub read at link time, so linking fails without a token or during a rate-limit wait,
and the store would then depend on GitHub availability for a purely local fact.
**Cost:** a repository rename or transfer gives a new canonical locator, so the old and new URLs
can exist as two links. The owner removes one. A rename is rare enough that a merge step is not
worth its code.

`run_id` is a plain value with no foreign key, as copied assistant messages keep their Run id.
A Run can be deleted with its Chat only, and the cascade removes the link first.

### D2. Generic `locator` column, PR-only admission

The column is text so that a later change admits issues or URLs by widening the parser, with no new
table. Only the parser decides admission now. The table carries
no `kind` column: the locator's form is the kind, and a second column could disagree with it.

### D3. Tools are `link` and `unlink`, classified `read_only`

Names follow `monitor({ path })` and the locator vocabulary. The classification follows the
`monitor` precedent: the call changes only a Chat-owned record and no file, process, or external
system. A `read-only` Run therefore admits them. The operator can still deny either tool with a
permission group. **Alternative:** `write_low_risk`. Rejected: it would block bookkeeping in
`read-only` while `monitor`, which persists more state and polls GitHub, stays admitted.

### D4. Status is read per list request, gated by `read`

`GET /chats/:chatId/links` loads the rows, then for each PR link asks `read` admission for the
canonical URL in the `default` mode for that Chat, the same check `monitor` uses at disclosure.
Admitted URLs go to GitHub as one GraphQL query with one aliased `repository(owner:, name:) { pullRequest(number:) }` field per link, since a link has no node id.
A link with no token, a denial, a rate-limit wait, or a missing PR returns without `status`; the
list never fails because of GitHub. **Alternative:** a cached status column refreshed by the
monitor poller. Rejected: most links have no monitor, and a cache needs a refresh policy for no
measured gain at one GraphQL point per list.

### D5. Owner routes

`GET /chats/:chatId/links`, `POST /chats/:chatId/links { url }`, and
`DELETE /chats/:chatId/links/:linkId`. They run as the owner under RLS, so another owner's Chat
returns the same `404` as a missing Chat. Add and remove check `archived` and return `409`, as
[`item-archive`](../../specs/item-archive/spec.md) requires.

### D6. Forks and shares

Owner fork copies only the rows `owner-chat-forks` names, so the fork path needs no change; a
test proves that `chat_links` stays out of the copy. Public share and shared-fork reads use their
own projections, which never join `chat_links`.

## Risks / Trade-offs

- **[R1] A model-chosen URL becomes a clickable row in the owner's UI.** → Only the
  `github.com/<owner>/<repo>/pull/<n>` form is admitted, the row renders the canonical locator,
  and the link opens with `rel="noopener noreferrer"`. No free-form label is stored.
- **[R2] The installation token makes PR status visible to every owner who links it.** → This is
  the accepted risk that `github-pull-request-monitoring` already added to the threat model. The
  status read uses the same `read` admission, so it widens nothing.
- **[R3] Cross-owner leak through the new table.** → Forced RLS plus the composite foreign key;
  the negative isolation test covers API and direct database reads.
- **[R4] Peer executors cannot call `link`.** → Accepted for this change. Detection in
  [#2331](https://github.com/usestead/stead/issues/2331) is the path for them.

## Migration Plan

One additive migration creates `chat_links` with its RLS policies. No backfill. Rollback is a
drop of the table; no other table references it.

---
type: Research
title: "Outbound pull request monitoring: cost, signal coverage and failure behavior"
description: "Measured conditional REST behavior, compact GraphQL signal coverage, token-type rate-limit models, failure handling and webhook-free GitHub App registration for polling pull requests."
tags: [github, polling, rate-limits, etag, graphql, github-app]
status: draft
sources:
  - id: rest-limits
    resource: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
    title: "Rate limits for the REST API"
  - id: rest-practices
    resource: https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
    title: "Best practices for using the REST API"
  - id: gql-limits
    resource: https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api
    title: "Rate limits and query limits for the GraphQL API"
  - id: rest-troubleshoot
    resource: https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api
    title: "Troubleshooting the REST API"
  - id: app-register
    resource: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app
    title: "Registering a GitHub App"
  - id: app-user-token
    resource: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
    title: "Generating a user access token for a GitHub App"
  - id: app-practices
    resource: https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app
    title: "Best practices for creating a GitHub App"
  - id: org-pat
    resource: https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/setting-a-personal-access-token-policy-for-your-organization
    title: "Setting a personal access token policy for your organization"
  - id: oauth-restrict
    resource: https://docs.github.com/en/organizations/managing-oauth-access-to-your-organizations-data/about-oauth-app-access-restrictions
    title: "About OAuth app access restrictions"
observed:
  date: 2026-12-10
  revisions:
    nodejs-node-prs: "68161, 67646, 68164, 68043, 68139 (active), 66792, 66836, 66879 (quiet)"
---

# Outbound pull request monitoring

Input to [#2267](https://github.com/usestead/stead/issues/2267) and the map
[#2265](https://github.com/usestead/stead/issues/2265). It fills five gaps that
the ticket's two probe comments left open. It decides nothing. Nothing was
pushed, commented on or triggered on any repository.

## Method and spend

One sequential poller ran for 25.8 minutes against eight public `nodejs/node`
pull requests, five updated within the hour and three untouched for weeks. It
ran eight rounds about 230 seconds apart. Each round issued one GraphQL
`nodes(ids:)` read, then conditional REST reads of the pull request, the head
commit's check runs (`per_page=100`) and the reviews. Raw rows are in
[observations.jsonl](./observations.jsonl). The scripts are in
[probes/](./probes/poll-nodejs-node.py), with
[extra probe output](./probes/extra-probes-result.json), produced by
[etag-and-error-probes.py](./probes/etag-and-error-probes.py).

| Resource | Spend                                                                                                                                                                                                 |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REST     | 69 counted requests (192 issued, 123 free 304s). `x-ratelimit-used` read 26 to 211 over the poll and 218 after the extra probes; a further 117 increments came from other sessions on the same login. |
| GraphQL  | about 30 points: 8 rounds at cost 3, plus a handful of cost-1 probes                                                                                                                                  |

The 69 is this poller's own count of non-304 responses. The counter also moved
for requests this poller did not make. Two of 123 consecutive 304 observations
show a jump in `x-ratelimit-used` (27 and 1). Concurrent use by other sessions
explains both, because no 304 call itself adds to the counter.

Limits of the sample: 25 minutes, one repository, eight pull requests. Nobody
pushed to a watched head, submitted a review, resolved a thread or edited a
comment on any of the eight. Those signals rest on schema and documentation
reading below, not on observation.

## Gap 1: conditional REST

**Do 304s consume the primary limit? No.** Confidence: high.

- GitHub's guidance says a conditional request "does not count against your
  primary rate limit if a `304` response is returned".[^rest-practices]
- Direct measurement agrees. Across 123 sequential 304 responses the
  `x-ratelimit-used` header did not move in 121. A dedicated probe on
  `check-runs` pages and on `usestead/stead` #2235 showed `used` unchanged
  across five 304s and +1 for each 200.
- The 304 itself carries the `x-ratelimit-*` headers, so a poller can read the
  budget from the response it already made.

**What fraction of authorized conditional requests return 304?** 168
conditional requests, 123 returned 304 (73%). Confidence: moderate, for this
sample only.

| Window | Endpoint   | 304 | 200 | 304 rate |
| ------ | ---------- | --- | --- | -------- |
| active | pull       | 18  | 17  | 51%      |
| active | check-runs | 22  | 13  | 63%      |
| active | reviews    | 35  | 0   | 100%     |
| quiet  | pull       | 6   | 15  | 29%      |
| quiet  | check-runs | 21  | 0   | 100%     |
| quiet  | reviews    | 21  | 0   | 100%     |

Findings that change the design:

- **The pull request ETag is unreliable on a busy repository.** Fifteen of 21
  conditional reads of pull requests that nobody touched for weeks returned 200. In every 200 the fields we tracked (`updated_at`, head SHA, comment,
  review-comment and commit counts) had not changed. The payload embeds
  repository objects, and some embedded field changed. The cause is unverified:
  two unconditional reads 45 seconds apart on one quiet pull request were
  byte-identical. On `usestead/stead` #2235 three consecutive conditional reads
  all returned 304. Low confidence that a small repository behaves better (one
  pull request), low confidence about the cause.
- **A 200 on the check-runs endpoint means a status change, not new runs.** All
  13 check-run 200s had the same run id set and the same total as the previous 200. A run moved from `in_progress` to `completed`. Check-run ids were stable
  across transitions.
- **Reviews never changed.** All 56 conditional review reads returned 304. This
  says nothing about the 304 rate once reviews arrive.

**Does page 1's ETag validate later pages? No.** Confidence: high.
`check-runs?per_page=10` returned a distinct ETag per page. Sending page 1's
ETag with the page 2 URL returned 200, as did page 2's ETag on page 1. Each
page validates only itself. A change confined to a later page leaves page 1
returning 304, so a poller that checks only page 1 can miss it. GitHub warns
that sort orders such as `sort=updated` reorder pages when an item changes, so
the poller must keep parameters fixed.[^rest-practices]

## Gap 2: signal changes in compact GraphQL versus REST

The compact projection is the ticket's shape: state, draft flag, review
decision, head OID and the last commit's `statusCheckRollup.state`. The probe
also read counts and per-check status to see what the compact shape hides. One
`nodes(ids:)` read of eight pull requests with 40 contexts each cost 3 points,
so the richer shape measured 3 points per round. No compact-shape run was made
here. The compact 1-point figure is the first probe comment on
[#2267](https://github.com/usestead/stead/issues/2267#issuecomment-7534384477).

| Change                    | Compact projection                | Observed here                                                     | Targeted read needed                            |
| ------------------------- | --------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------- |
| New push                  | `headRefOid` changes              | Not observed. Per schema the head OID is the pull request's head. | None. Reconcile on a changed OID.               |
| Check completes or starts | Unchanged unless the rollup flips | 16 check changes in 25 min. The rollup state changed once.        | Yes, for progress. Read contexts or check-runs. |
| Workflow rerun, same head | Unknown                           | Not observed.                                                     | Yes. See below.                                 |
| New review                | `reviewDecision` may stay put     | Not observed.                                                     | Yes, `reviews(last:1)` or `totalCount`.         |
| Review-thread reply       | Unchanged                         | Not observed.                                                     | Yes, thread comments.                           |
| Review-thread resolve     | Unchanged                         | Not observed.                                                     | Yes. Only `isResolved` carries it.              |
| Issue comment edit        | Unchanged                         | Not observed.                                                     | Yes. `totalCount` does not move on an edit.     |

What the observations support:

- **Rollup state hides most CI progress.** In 25 minutes the rollup `state`
  changed once (`PENDING` to `FAILURE` on #68164). Another pull request showed
  five checks completing at once and a sixth later while the rollup stayed
  `PENDING`, and `contexts.totalCount` never moved (61, 59 and 36 contexts held
  constant). A poller keyed on `state` alone sees a pending rollup for the whole
  run. Confidence: high for this sample.
- **`totalCount` of contexts is not a progress signal either.** It counts
  entries, not their status. A cheap progress signal needs the statuses or a
  count of pending contexts.
- **Check-run ids are stable across status transitions.** Each transition kept
  the id and changed `status` and `conclusion`. An id-keyed diff therefore sees
  progress, and a name-keyed diff sees the same transition. The ticket notes the
  current skill keys on display names. Confidence: high.
- **Reruns stay unmeasured.** `CheckRun` exposes no attempt field. The nearest
  is `checkSuite.workflowRun.runAttempt`, which was 1 for every workflow check
  and `null` for checks from other apps.[^schema] Whether a rerun makes new
  check-run ids in the same suite, or reuses them, was not observed because
  nobody reran anything. Treat a rerun as a signal that needs one targeted
  experiment on a repository the project controls. Confidence: unknown.
- **Thread state lives only in GraphQL.** `PullRequestReviewThread` has
  `isResolved`, `resolvedBy` and `isOutdated` and no `updatedAt`. Replies are
  visible through `comments(last:1).updatedAt`, a resolve through no timestamp.
  The REST review-comments endpoint carries no resolved flag. Confidence:
  moderate, from the schema only.
- **Comment edits do not change `totalCount`.** A comment node has
  `updatedAt` and `lastEditedAt`. Whether editing a comment moves the pull
  request's own `updatedAt` was not observed. Confidence: unknown.

[^schema]: Field lists from GraphQL introspection of `CheckRun` and `PullRequestReviewThread`.

## Gap 3: rate-limit model by token type

Sources are the REST and GraphQL rate-limit pages.[^rest-limits][^gql-limits]
Confidence: high for the figures, moderate for how they combine.

| Token                         | REST primary                                                                                                                                   | GraphQL primary                                                         | Budget shared with                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Classic or fine-grained PAT   | 5,000 requests per hour per user                                                                                                               | 5,000 points per hour per user                                          | Every other token of the same user across apps                      |
| OAuth app user token          | Same per-user limit                                                                                                                            | Same per-user limit                                                     | Same user budget. A client-ID/secret call has its own 5,000 per app |
| GitHub App user access token  | Same per-user limit (15,000 if the app is owned by an Enterprise Cloud organization)                                                           | Same per-user limit (10,000 if enterprise-owned app)                    | Same user budget                                                    |
| GitHub App installation token | 5,000 per installation, plus 50 per repository over 20 and 50 per user over 20 (org installations), 12,500 maximum. 15,000 on Enterprise Cloud | 5,000 points per installation, same scaling, 10,000 on Enterprise Cloud | The installation only                                               |
| `GITHUB_TOKEN` in Actions     | 1,000 per hour per repository                                                                                                                  | 1,000 points per hour per repository                                    | The repository                                                      |

Consequences for Stead:

- A user-level credential (PAT, OAuth, App user token) pools into one per-user
  budget. A higher-limit app drains the same pool: the docs give the example of
  a 15,000 app using 10,000 requests and leaving a PAT with nothing.
- A per-Owner grant therefore competes with that Owner's other tools. An
  installation token does not, but it does not carry one Owner's access.
- GraphQL points and REST requests are separate counters. The same login has
  both.
- GraphQL cost is the node-request total divided by 100, minimum 1. The measured
  3-point shape fits that rule. The cap is 500,000 nodes per call.

Secondary limits that matter for polling, shared across REST and GraphQL:

- At most 100 concurrent requests. GitHub advises serial requests.
- At most 900 points per minute per REST endpoint group and 2,000 per minute for
  GraphQL. A GET or a query costs 1, a write costs 5.
- At most 90 seconds of CPU time per 60 seconds, 60 of them for GraphQL.
- Content creation, 80 per minute and 500 per hour. Polling does not touch it.
- No endpoint reports secondary-limit state.

How the limits signal:

| Limit              | REST                                                                    | GraphQL                                                     |
| ------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| Primary exhausted  | 403 or 429, `x-ratelimit-remaining: 0`                                  | Status 200 with an error, `x-ratelimit-remaining: 0`        |
| Secondary exceeded | 403 or 429, message names a secondary limit, `retry-after` when present | 200 or 403 with an error, `retry-after` when present        |
| Query too costly   | Not applicable                                                          | 502 or 504 after a 10-second timeout, extra points possible |

The status code alone does not tell primary from secondary. Read
`x-ratelimit-remaining` and the message body. `x-ratelimit-reset` is UTC epoch
seconds.

## Gap 4: failure behavior

**Head change between two reads in one poll.** Read `headRefOid` from the same
GraphQL response that supplied the rollup. The query used here returned the last
commit's `oid` and the pull request's `headRefOid` together, and they matched in
all 64 observations. Confidence: high for matching in a single response. When a
second read (REST check-runs by SHA, for example) follows, compare its SHA to the
first response's `headRefOid`. A mismatch means a push landed. Discard the
second read, mark the observation stale and re-read. A REST check-runs URL
contains the SHA, so a stale SHA reads the old head's checks and cannot mix
heads silently. The cost is a wasted request, not a wrong observation.

**Partial GraphQL errors.** GraphQL returned status 200 with both `data` and
`errors` in two probes. A missing repository gave `b: null` and an error with
`type: "NOT_FOUND"` and `path: ["b"]`, while the other alias returned data. A
`nodes(ids:)` read of two invalid ids gave `[null, null]` and one error per
index. The docs add that GitHub may stop a request on a resource limit and
return partial results with an error.[^gql-limits] Rule: treat a pull request as
observed only when its `path` has no error and its node is non-null. Keep the
previous observation for the others and mark them stale. Never read a null node
as "closed" or "deleted". Confidence: high for the shape, moderate for coverage
of error types.

**Lost access.** For a private repository the token cannot see, REST returns 404
rather than 403, to avoid confirming the repository exists.[^rest-troubleshoot]
A live probe of a nonexistent repository returned 404 with `Not Found`. GraphQL
returns `NOT_FOUND` for a repository alias, as the partial-error probe shows.
Consequence: a 404 or `NOT_FOUND` cannot separate "deleted", "renamed",
"revoked" and "token lost scope". Confidence: high for the status, high that
the cases are indistinguishable from the response alone. A 403 on an existing
repository usually means a permission or policy refusal, or a rate limit, so
check `x-ratelimit-remaining` first. An organization may also block a token
outright. A policy that restricts access by classic or fine-grained PATs
rejects calls to that organization's resources.[^org-pat] The docs give no
status code for that case. Confidence: unknown on the code.

**Recommended backoff.** From the docs[^rest-limits][^rest-practices]:

1. Honor `retry-after` when present.
2. Otherwise, if `x-ratelimit-remaining` is 0, wait until `x-ratelimit-reset`.
3. Otherwise wait at least one minute, then back off exponentially with a retry
   cap.
4. Issue requests serially. GitHub warns that continued requests while limited
   can ban the integration.
5. Keep the last good observation and mark it stale. Do not report stale as
   green.

## Gap 5: GitHub App with webhooks disabled

- **Webhooks can be off.** Registration has an Active checkbox. The docs say to
  deselect it when the app does not want events, and the webhook URL matters
  only when Active is selected.[^app-register] Confidence: high.
- **Device flow needs no callback.** The device-code request takes only the
  `client_id`. The token poll takes `client_id`, `device_code` and the grant
  type, with no `client_secret` or `redirect_uri`. The app must enable "Device
  Flow" in its settings, otherwise the poll fails with `device_flow_disabled`.
  The callback URL is ignored when the app does not use user authorization in a
  browser.[^app-user-token] Confidence: high.
- **Expiring user tokens.** An expiring user access token lasts 8 hours with a
  refresh token that lasts 6 months. Refresh uses `grant_type=refresh_token`.
  The doc does not list the refresh parameters in the retrieved text, so whether
  a `client_secret` is required on refresh is unverified here. GitHub states
  that apps and OAuth apps registered on or after 5 January 2027 support only
  expiring user tokens.[^app-practices] Confidence: high for lifetimes, unknown
  for the refresh parameters.
- **Access is an intersection.** A user token reaches only what both the user
  and the app can reach.[^app-user-token] An organization's private repository
  needs the app installed there with that repository selected, and the user
  needs access to it. Confidence: moderate. The retrieved docs state the
  intersection rule but not the install requirement in so many words.
- **Organization implications.** Installing the app needs an organization
  owner or a member who may manage apps, and the install picks all or selected
  repositories. OAuth-app access restrictions apply to OAuth apps, not to GitHub
  Apps.[^oauth-restrict] A PAT-based alternative faces organization policy: a
  fine-grained PAT needs owner approval by default for private resources, and an
  organization may restrict both PAT kinds outright.[^org-pat] Confidence:
  moderate, since the install-approval flow was not retrieved.
- **Polling is still the transport.** GitHub's own guidance prefers webhooks
  over polling.[^app-practices] A webhook-free app gives up that path and relies
  on the per-user budget above.

## Recommendation for #2268

Input only. No transport or cadence decision follows from this note.

- **Candidate transport.** A single GraphQL `nodes(ids:)` read per Owner grant,
  batched across that Owner's watched pull requests, with a richer per-check
  projection than the compact shape. Measured at 3 points per round for eight
  pull requests with 40 contexts each. Moderate confidence.
- **Cadence.** At 3 points per round, 60 seconds costs 180 points per hour and
  120 seconds costs 90, both inside a 5,000-point per-user pool. Cost scales with
  the richer projection and with batch size, so re-measure at the real shape.
  Back off to a slower cadence when no state changes.
- **Do not rely on the REST pull ETag as the idle detector on a busy
  repository.** It returned 200 for 71% of untouched pulls in the sample. The
  GraphQL read measured 3 points per round for the richer shape and does not
  depend on it.
- **Use REST conditional reads for check-runs and reviews when needed.** Both
  were stable validators here. 304s are free, so they suit detail follow-ups.
  Read every page, because page 1's ETag validates only page 1.
- **Signals that need targeted reads.** CI progress inside a pending or failed
  rollup, review-thread replies and resolves, new reviews that leave
  `reviewDecision` unchanged, and comment edits. Reruns need a controlled
  experiment first.
- **Backoff.** Serial requests, `retry-after`, then `x-ratelimit-reset`, then
  exponential backoff with a cap. Retain the last observation, mark it stale
  and never show stale as green.
- **Failure semantics.** Compare `headRefOid` across reads in one poll. Treat any
  `errors[].path` entry or null node as unobserved, not as closed. Treat 404 and
  `NOT_FOUND` as "access lost or gone" and ask the Owner to reauthorize.
- **Grant.** A webhook-free GitHub App with device flow gives an expiring user
  token with no public endpoint. It shares the Owner's per-user budget with all
  of their other tools, so keep a per-Owner budget guard.

## Open items

- Observe a push, a rerun, a new review, a thread resolve and a comment edit on a
  repository the project controls. This study could not trigger them.
- Find the cause of the unstable pull ETag. Diff two 200 bodies that share an
  ETag-eligible state.
- Confirm the refresh-token parameters and the organization install flow from
  the full App docs.

[^rest-limits]: [Rate limits for the REST API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

[^rest-practices]: [Best practices for using the REST API](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api).

[^gql-limits]: [Rate limits and query limits for the GraphQL API](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api).

[^rest-troubleshoot]: [Troubleshooting the REST API](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api).

[^app-register]: [Registering a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app).

[^app-user-token]: [Generating a user access token for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app).

[^app-practices]: [Best practices for creating a GitHub App](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app).

[^org-pat]: [Setting a personal access token policy for your organization](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/setting-a-personal-access-token-policy-for-your-organization).

[^oauth-restrict]: [About OAuth app access restrictions](https://docs.github.com/en/organizations/managing-oauth-access-to-your-organizations-data/about-oauth-app-access-restrictions).

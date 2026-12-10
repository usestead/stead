## Why

A Chat that opens or reviews a pull request has no way to learn that CI failed, a reviewer
answered, or the PR merged, short of an Owner message or a Run that polls in a loop. The
`monitor` capability ships with Bash as its only source
([#2278](https://github.com/usestead/stead/issues/2278)). The map
[#2265](https://github.com/usestead/stead/issues/2265) names GitHub pull requests as the second
source, and every input decision is closed: lifecycle
([#2266](https://github.com/usestead/stead/issues/2266#issuecomment-7536244670)), cost and
coverage ([#2267](https://github.com/usestead/stead/issues/2267#issuecomment-7596356439)),
signals and freshness ([#2268](https://github.com/usestead/stead/issues/2268#issuecomment-7596701981)),
the feature boundary ([#2269](https://github.com/usestead/stead/issues/2269#issuecomment-7596867363)),
and the spec grilling on [#2310](https://github.com/usestead/stead/issues/2310#issuecomment-7597458717).

## What Changes

- `monitor({ path })` accepts `https://github.com/<owner>/<repo>/pull/<n>`. A registry keyed by
  locator picks the source: `job://` goes to Bash, a GitHub PR URL goes to GitHub, and anything
  else returns `invalid_path`.
- Stead polls GitHub with outbound requests only. It polls every 60 s while the PR is active and
  every 5 min while it is idle. One poll job per credential observes each watched PR once for all
  of its watches, in `nodes(ids:)` batches of up to 100.
- These changes wake the Chat:
  - the first CI failure on the current head;
  - the CI rollup settling;
  - a submitted review or thread reply;
  - a new conversation comment;
  - a merge conflict appearing;
  - a merge or close, which also ends the watch.

  Everything else is visible when the Chat inspects the PR, without a wake.

- A quota or transient failure never ends a watch. The watch goes stale, and its next wake
  carries a gap notice that says changes in the gap can be missing. Lost upstream access (`404`,
  `NOT_FOUND`, `FORBIDDEN`, or a permission `403`) stores one Run-less access carrier on loss and one on restore. Polling continues until expiry.
- Every monitor gets one common lifecycle record. Each source sets its own duration bounds: Bash
  keeps a 30 min default and a 2 h maximum, and a GitHub watch defaults to 24 h with a 7-day
  maximum. The Owner lists and stops all monitors of a Chat through one API.
- **BREAKING** (operator config): the GitHub token moves from `tools.webAdapters.github.token` to
  a new top-level `github: { token? }` entry, with no alias. `tools.webAdapters.github` accepts
  only `true` or `false`. During a GitHub rate limit wait, `read` skips the adapter without a
  request and falls through as `native-file-tools` already requires.
- **BREAKING** (HTTP API): the monitor endpoints move from `/chats/:chatId/jobs/monitors` to
  `/chats/:chatId/monitors`, because a monitor is no longer a Bash job resource.
- The threat model adds one accepted risk. An installation GitHub token makes everything it can
  read available to every Owner through `read`, `monitor`, and later `search`.

## Non-goals

- Owner-scoped GitHub Credentials and least-privilege private access. These belong to
  [#2273](https://github.com/usestead/stead/issues/2273) and
  [#2274](https://github.com/usestead/stead/issues/2274).
- GitHub Enterprise hosts, webhooks, and any public endpoint.
- GitHub code search ([#2276](https://github.com/usestead/stead/issues/2276)). It cites the
  threat-model entry that this change adds.
- Wakes on thread resolution, comment edits, draft or label changes, or a push.
- Linking a PR that a Chat creates to that Chat automatically.

## Assumptions

- The first rollout has one Owner, who is also the operator. Everyone else who can reach the
  installation token has the same access.
- Reruns, thread replies, and resolves have not been observed live
  ([#2267](https://github.com/usestead/stead/issues/2267#issuecomment-7596356439) open items).
  Count-based detection is measured. Implementation verifies each wake on a repository the
  project controls before the source ships (tasks.md).

## Capabilities

### New Capabilities

- `github-pull-request-monitoring`: the GitHub PR monitor source. It covers the locator,
  polling cadence, wake signals, notices, stale and lost-access behavior, and the shared poller.

### Modified Capabilities

- `resource-monitoring`: the monitor accepts any registered source locator. It also gets
  per-source duration bounds, one inspect and stop surface across sources, and a Chat cap shared
  by all sources.
- `instance-config`: adds a top-level `github` entry. `tools.webAdapters.github` loses its
  settings object.
- `context-injection`: a monitor `access` item has a Run-less host carrier that follows the
  digest-only carrier rules and waits for a live Run to end.

## Impact

- **Code:** `apps/api/src/runs/monitor-source.ts` becomes a source registry. `apps/api/src/jobs/bash-monitor*`
  moves onto the common lifecycle table. A new built-in GitHub module owns the parts that
  `read` and `monitor` share: locator parsing, the REST and GraphQL client, backoff, and
  credential selection. This code moves out of `apps/api/src/web/adapters/github/` into the `github` feature, which registers the `read` adapter itself. The tool schema stops
  hard-coding `max(7200)`, and the `monitor` description and failure template name both sources and
  `pr_closed`.
- **Database:** a common `monitors` table. Bash cursors and GitHub seen ids and reported heads are detail tables,
  both under forced RLS. Two installation tables hold the shared snapshot and the watch leases.
  They have no Owner column, and forced RLS admits only the GitHub module's system lane (design.md
  D4). `bash_monitors` is dropped without a backfill: active Bash monitors and pending monitor
  notices end at deploy, and their jobs still settle.
- **API:** monitor endpoints at `/chats/:chatId/monitors`. The generated client regenerates.
- **Config:** a new top-level `github`. `tools.webAdapters.github.token` is refused at startup.
- **Docs:** the operator pages for web adapters and monitoring, and the threat model's accepted
  risks.

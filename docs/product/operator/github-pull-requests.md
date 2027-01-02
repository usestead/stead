---
summary: "Configure GitHub pull request monitors: the token, permissions, poll cadence, request cost, staleness, and rollback"
read_when:
  - you are enabling `monitor` on GitHub pull request URLs
  - a pull request monitor is stale or lost access
  - you are rolling back the pull request monitor source
  - a Chat link in the Changes section shows no status
behavior:
  - ../reference/tools/monitor.md
---

# GitHub pull request monitors

A `monitor` call on a `https://github.com/{owner}/{repo}/pull/{n}` URL watches
that pull request for its Chat. The Chat receives one notice per batch for a
failed or settled CI run, a new review or comment, a new merge conflict, or a
merge or close. A merge or close settles the monitor.

## Configuration

```jsonc
"github": { "token": "{env:GITHUB_READ_TOKEN}" },
"tools": {
  "permissions": {
    "monitor": { "allow": true },
    "read": { "allow": true }
  }
}
```

- `github.token` is required. Without it a pull request monitor is
  `unavailable`, because the monitor reads GraphQL. Use a fine-grained,
  read-only token limited to the repositories every owner may read: one
  installation token reads for every owner
  ([threat model](../threat-model.md#accepted-risks)).
- The monitor and a `read` of the pull request URL must both be allowed in
  `default` mode. `read` is offered only when `machines.default` names a
  Machine ([Machines](machines.md)); without it, `monitor` on a pull request
  URL returns `permission_denied`. A supplied `tools.permissions` map is the
  whole policy, so keep the groups of the other tools you use. A one-Run `bypass` does not carry over to a monitor. A rule
  that later rejects the URL stops the monitor and withholds its notice.
- GitHub API requests follow the `read` address rules and never leave
  `api.github.com`.
- `durationSeconds` defaults to 86400 and accepts up to 604800. Pull request
  and Bash monitors share the limit of eight active monitors per Chat.

## Cadence and cost

One poll chain runs per token. Each poll asks for every watched open pull
request in `nodes(ids:)` requests of up to 100 pull requests, and reads a
changed pull request's checks and activity in further requests.

| State of the pull request                                            | Poll interval |
| -------------------------------------------------------------------- | ------------: |
| a check of its head is pending, or it changed in the last 10 minutes |          60 s |
| otherwise                                                            |         300 s |

Each monitor compares the shared snapshot at half that interval, so a change
reaches its Chat within about one poll plus 5 seconds of batching. Two Chats on
one pull request share one request.

Every GraphQL request costs 1 point. A poll that finds no change costs 1 point.
A changed pull request costs 2 to 5 points: the poll plus a page of checks, of
reviews, or of comments, each page of up to 100 checks or 20 items one more
point. Measured on a controlled repository, polls ran about 61 s apart while a
check was pending and 300 s apart when idle, and a change reached its Chat 45 s
to 4.5 minutes after GitHub recorded it.

## Chat link status

The token also feeds Chat link status. `GET /api/v1/chats/:chatId/links`,
which the Session details **Changes** section reads, shows each linked pull
request's title, state, line counts, and CI rollup when `github.token` is set,
`read` is offered, and the `read` group admits the link URL in `default` mode
and again the URL GitHub returns. Otherwise the link shows only its URL and
number. A list sends one GraphQL request for all of a Chat's admitted links.
Each API process sends at most one such request per Chat a minute, unless
the Chat's links change, and none while it knows a rate limit wait; with
several API processes, each keeps its own minute. The request cost 1 point
for 1, 10, and 50 links when measured on 2026-12-19.

Linked GitLab merge requests show the same status. They need no token: an
enabled `gitlab` [web adapter](web-adapters.md#gitlab) is enough, and turning
that adapter off stops their status too. A list sends one GitLab request for
each five projects it links, with the `gitlab.com` token when one is set.

A request that returns nothing logs one warning from `ChatLinksService`
with the number of admitted links it covered, the failure class, and the
HTTP status, for example `for 2 GitHub link(s): http_status 401.` for a revoked
token. The log holds no upstream text: no message, response body, or
refused URL.

## Staleness

- A rate limit or a failed poll marks the monitor `stale` with a reason and
  the time of the last good observation. The process sends no request with the
  token until GitHub's wait ends. When polling recovers with a change, its
  notice names the gap. A recovery without a change sends nothing, and
  `GET /api/v1/chats/:chatId/monitors` keeps the last gap (`gapReason`,
  `gapStart`, `gapEnd`) after recovery.
- Lost access (a `404`, `NOT_FOUND`, `FORBIDDEN`, or a `403` that is not a rate
  limit) marks the monitor `stale` with the reason `access`. The Chat receives
  one lost-access message that starts no Run, and one more when access
  returns. While a Run is live, the message waits until that Run ends. The
  monitor keeps checking every 150 seconds until it expires.

## Rollback

A revision without the pull request source sends no notice for existing pull
request monitors. Stop them first with
`DELETE /api/v1/chats/:chatId/monitors/:monitorId`, or let them expire. The
monitor tables stay in place, so a later upgrade needs no migration step.

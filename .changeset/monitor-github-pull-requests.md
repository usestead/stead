---
"api": minor
"web": patch
---

- Monitors of every source share one registry and one list. Inspect and stop
  moved from `/api/v1/chats/:chatId/jobs/monitors` to
  `/api/v1/chats/:chatId/monitors`, and each item reports its source kind and
  stale state. BREAKING: the migration deletes every existing monitor and its
  pending notice. Stop all processes, back up the database, migrate, then start
  the new revision. Rolling back restores the backup and loses every later
  write.
- The `monitor` tool states the duration bounds per source. A Bash monitor still
  accepts 1 through 7200 seconds.
- BREAKING: the GitHub token moved from `tools.webAdapters.github.token` to the
  top-level `github.token`, and `tools.webAdapters.github` takes only `true` or
  `false`. Startup fails and names `github.token` until the value is moved.
  Rolling back to an earlier release moves it back. After a GitHub rate limit,
  the process sends no request with the token until the wait ends, and `read`
  falls through meanwhile.

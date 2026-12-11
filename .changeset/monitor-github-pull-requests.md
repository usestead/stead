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
- The `monitor` tool accepts a GitHub pull request URL and needs
  `github.token`. One poll per token reads every watched pull request every
  60 seconds while its CI runs, and every 300 seconds otherwise. A Chat
  receives one notice per batch for a failed or settled CI run, a new review
  or comment, a new merge conflict, or a merge or close; a merge or close ends
  the monitor. A rate limit or lost access marks the monitor stale, and the
  next notice names the gap. Lost access sends the Chat one message that starts
  no Run, after any live Run ends, and one more when access returns. Each Chat's `read` admission of the URL is
  rechecked before every notice; a rejection stops the monitor and withholds
  its notice. A revision without the pull request source sends no notice for
  existing pull request monitors, so stop them before rolling back.

---
"api": minor
---

- **Schedules.** Ask in a Chat for a reminder or a report that comes again and
  again, such as "every weekday at 08:00, summarize my open pull requests". The
  assistant records it with the new tool `schedule`, and Stead starts a Run in
  that Chat at each time, with nobody present. `unschedule` removes it. A
  schedule waits while the Chat is busy and fires once after downtime. Its Run
  has the mode `default` at most and uses no login of the owner. It cannot watch
  anything or write to another Chat.
- **Operators:** allow the tools with the permission groups `schedule` and
  `unschedule`, and run `pnpm db:provision-rls` after the migration. `failover`
  takes the new Run origin `schedule`.

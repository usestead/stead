---
"api": minor
"web": minor
---

- **Schedules.** Ask in a Chat for a reminder or a report that comes again and
  again, such as "every weekday at 08:00, summarize my open pull requests". The
  assistant records it with the new tool `schedule`, and Stead starts a Run in
  that Chat at each time, with nobody present. `unschedule` removes it. A
  schedule waits while the Chat is busy and fires once after downtime. Its Run
  has the mode `default` at most and uses no login of the owner. It cannot watch
  anything or write to another Chat.
- **See and stop them.** Session details lists the schedules of the open Chat,
  and the new Settings page **Schedules** lists those of every Chat. Each entry
  shows when it runs next, or since when it is due and why it cannot start. You
  can pause, resume, or delete it there. In the transcript, a scheduled turn
  starts with the title of its schedule and its planned time.
- **Operators:** allow the tools with the permission groups `schedule` and
  `unschedule`, and run `pnpm db:provision-rls` after the migration. `failover`
  takes the new Run origin `schedule`.

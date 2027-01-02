---
"api": patch
"machine": minor
---

- Keep background jobs running when the Machine daemon stops, crashes, or is
  replaced. A job supervisor runs each command, and the next daemon reports the
  real result. Under `systemd`, set `KillMode=process` and `OOMPolicy=continue`
  for the daemon, or its stop still ends the jobs.
- Say that the reason is not known when a job ended without a result, instead
  of naming a daemon restart. The record of a `lost` job now also says to check
  the environment before the command runs again.
- Start `bash` jobs without the `setsid` program, and refuse a start on a
  Machine without `bash`.
- Replace an outdated Machine daemon at the next connection also while jobs run.
  Before, a Machine that always had a job never got its upgrade.

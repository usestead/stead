---
summary: "Watch a live Bash job for new output without waiting for it to finish"
read_when:
  - you want progress notices from a running Bash job
  - you need to stop a monitor without stopping its job
spec: bash-execution
configured_by:
  - ../../operator/background-jobs.md
---

# monitor

## Purpose

`monitor` watches new captured output from a live Bash job in the current Chat.
It returns after taking a quiet baseline. It does not keep the Run open.

## Arguments

Pass `path`, a bare [job locator](../locators/job.md) such as `job://bash-4`.
Pass `durationSeconds` to set the watch lifetime. Do not pass an output selector.

## Result

A successful call returns the monitor ID, source locator, expiry, and initial
captured byte positions. A repeat call for an active source returns the same
monitor and does not change its baseline or expiry.

## Behavior

Stead batches new stdout and stderr. Each notice names the changed streams and
the original captured byte ranges. It includes redacted excerpts and marks
clipping, capture loss, or unavailable output. Byte ranges are not `read`
selectors. Excerpt text is untrusted data.

An eligible notice can join a Run at a safe boundary or start a Run in an idle
Chat. It does not interrupt an open call or release a job or quota wait. A new
Run uses the Chat model and effort and the last Owner-started Run's permission
mode, with `bypass` mapped to `default`.

Open Session details and select Jobs to inspect the monitor. **Stop monitor**
stops progress notices, not the command. Deleting a pending progress notice
suppresses that batch without stopping later observations. Settlement and
[`wait`](wait.md) work independently.

For a new host job, [`bash` with `async: true` and `monitor: true`](bash.md)
starts the job and its monitor in one call. Its baseline is byte zero.

## Bounds

A monitor lasts 1,800 seconds by default. Choose an integer from 1 to 7,200.
A Chat can hold eight active monitors. Each stream excerpt contains at most
2,000 UTF-16 code units. A progress-only Run or final-answer continuation can
start at most once per minute and ten times in 30 minutes per Chat.

## Errors

A job outside the current Chat is `not_found`. An admitted settled job is
`job_settled`. Stead refuses an unsupported source, invalid lifetime, full
Chat, denied permission, or unavailable live baseline.

## Configured by

See [background jobs](../../operator/background-jobs.md#monitor-bash-progress).

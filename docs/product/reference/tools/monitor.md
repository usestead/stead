---
summary: "Watch a live Bash job for new output, or a GitHub pull request for changes that need action"
read_when:
  - you want progress notices from a running Bash job
  - you want a notice when a GitHub pull request fails CI, gets a review, or merges
  - you need to stop a monitor without stopping its job
spec: bash-execution
configured_by:
  - ../../operator/background-jobs.md
---

# monitor

## Purpose

`monitor` watches new captured output from a live Bash job in the current Chat,
or one open GitHub pull request. It returns after taking a quiet baseline. It
does not keep the Run open.

## Arguments

Pass `path`, a bare [job locator](../locators/job.md) such as `job://bash-4`,
or a pull request URL, `https://github.com/OWNER/REPO/pull/N`. Pass
`durationSeconds` to set the watch lifetime. Do not pass an output selector.

## Result

A successful call returns the monitor ID, source locator, expiry, and baseline:
the initial captured byte positions of a job, or the state, head commit, CI
rollup, and review and comment counts of a pull request. A repeat call for an
active source returns the same monitor and does not change its baseline or
expiry. Two URLs of one pull request are one source.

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

A pull request monitor reports the first CI failure on the current head, a
settled CI rollup, a submitted review, a new conversation comment, a new merge
conflict, and a merge or close. A merge or close ends the monitor. The baseline
is quiet: failures and activity present at the start are not reported. A
notice names each change, its authors, the pull request URL, and the head
commit. It contains no review or comment text, and GitHub names in it are
untrusted data. Stead polls GitHub with the installation's GitHub token and
checks `read` permission for the pull request URL, in `default` mode, at the
start and before each notice. A denial stops the monitor. A GitHub rate limit
or outage marks the monitor stale without a notice. A notice at recovery states
the gap; a recovery without a change sends none. Token setup, polling cost, and
lost access are in
[GitHub pull request monitors](../../operator/github-pull-requests.md).

## Bounds

A job monitor lasts 1,800 seconds by default. Choose an integer from 1 to
7,200. A pull request monitor lasts 86,400 seconds by default. Choose an
integer from 1 to 604,800. A Chat can hold eight active monitors of both
kinds. A pull request notice names at most 10 failed checks and at most 10
reviews and comments, and counts the rest. Each stream excerpt contains at most
2,000 UTF-16 code units. A progress-only Run or final-answer continuation can
start at most once per minute and ten times in 30 minutes per Chat.

## Errors

A job outside the current Chat, or a pull request the token cannot see, is
`not_found`. An admitted settled job is `job_settled`, and a merged or closed
pull request is `pr_closed`. A pull request monitor without a configured
GitHub token is `unavailable`. Stead refuses an unsupported source, invalid
lifetime, full Chat, denied permission, or unavailable live baseline.

## Configured by

See [background jobs](../../operator/background-jobs.md#monitor-bash-progress).

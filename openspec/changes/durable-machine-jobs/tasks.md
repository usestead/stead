# Tasks

## Delivery order

`master <- durable-machine-jobs/proposal <- durable-machine-jobs/runner <- durable-machine-jobs/finalize`

One implementation layer holds the runner, the takeover, and the replacement. A runner without the takeover
would run a job that the next daemon calls `lost`.

| Layer      | Contents                                                | Estimate                        |
| ---------- | ------------------------------------------------------- | ------------------------------- |
| `proposal` | This change                                             | 450 lines                       |
| `runner`   | The runner, the takeover, the stop, `attach`, the cause | 1,700 lines, half of them tests |
| `finalize` | Spec sync and archive                                   | moves only                      |

The scenarios of the `machine-daemon` delta are the acceptance of #1946.

## 1. `durable-machine-jobs/runner`

- [ ] 1.1 Turn the two probes of the design into tests of the runner: the free lock after a `SIGKILL`, and the detached process that comes to the runner. Measure the memory of one runner, and record it in the design.
- [ ] 1.2 Move the start, the output, the lifetime, and the result into the runner (D1, D3). Keep each test of `apps/machine/tests/jobs.rs` that does not contradict the delta. Verify each scenario of "A job runs under a runner of its own" and "The result of a job never changes" against the real binary.
- [ ] 1.3 Take over the jobs of an earlier daemon (D2). Verify each scenario of "A restarted daemon reports unfinished jobs as lost" with a daemon that is killed and started again. Simulate the reboot with another boot id.
- [ ] 1.4 Send a stop to the runner, and end the processes that left the group (D4). Verify each scenario of "An unproved stop settles a job as lost", also for a job that was taken over.
- [ ] 1.5 Replace a busy daemon in `attach` (D6). Verify each scenario of "An outdated daemon is replaced when it runs no job" with two binaries, and the count of the limit after a restart.
- [ ] 1.6 Add the cause to the protocol and its text to the API (D5). Verify the `background-jobs` delta with an API integration test against the real daemon.
- [ ] 1.7 Update the operator page, the locator page, the threat model, and the glossary, and add the changeset. Verify `pnpm lint:markdown`.

## 2. `durable-machine-jobs/finalize`

- [ ] 2.1 Sync the deltas, archive the change, and verify `pnpm exec openspec validate --all --strict`. This needs approval of the proposal first.

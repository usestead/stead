# Tasks

## Delivery order

`master <- durable-machine-jobs/proposal <- durable-machine-jobs/supervisor <- durable-machine-jobs/replacement <- durable-machine-jobs/finalize`

A supervisor without the takeover would run a job that the next daemon calls `lost`, so both are in one layer.

| Layer         | Contents                                             | Estimate                        |
| ------------- | ---------------------------------------------------- | ------------------------------- |
| `proposal`    | This change                                          | 450 lines                       |
| `supervisor`  | The supervisor, the takeover, the stop, the API text | 1,500 lines, half of them tests |
| `replacement` | `attach` with running jobs                           | 350 lines                       |
| `finalize`    | Spec sync and archive                                | moves only                      |

The scenarios of the two deltas are the acceptance of #1946.

## 1. `durable-machine-jobs/supervisor`

- [x] 1.1 Move the start, the output, the lifetime, and the result into the supervisor (D1, D3). Keep each test of `apps/machine/tests/jobs.rs` that does not contradict the delta. The four that read a process id from `job.json` take it from the output of their command. Verify each scenario of "A job runs under a supervisor of its own" and "The result of a job never changes" against the real binary. Measure the start and the memory of one supervisor, and record both in the design.
- [x] 1.2 Take over the jobs of an earlier daemon (D2). Verify each scenario of "A restarted daemon reports unfinished jobs as lost" with a daemon that is killed and started again, and the count of the limit after a restart. Simulate the reboot with another boot id. Verify that a daemon with a running job ends within one second of `SIGTERM`.
- [x] 1.3 Send a stop through the named pipe (D4). Verify a stop after a takeover, a second stop, a stop at the end of the command, and a stop without a supervisor.
- [x] 1.4 Add the text for a `lost` job without a cause to the API (D5). Verify the `background-jobs` delta with an API integration test against the real daemon.
- [x] 1.5 Update the locator page, the operator page, the threat model, and the glossary, and add the changeset. Verify `pnpm lint:markdown`.

## 2. `durable-machine-jobs/replacement`

- [ ] 2.1 Replace a busy daemon in `attach` (D6). Verify each scenario of "An outdated daemon is replaced when it runs no job" with two builds of the binary.
- [ ] 2.2 Update the upgrade section of the operator page and the changeset. Verify `pnpm lint:markdown`.

## 3. `durable-machine-jobs/finalize`

- [ ] 3.1 Sync the deltas, archive the change, and verify `pnpm exec openspec validate --all --strict`. This needs approval of the proposal first.

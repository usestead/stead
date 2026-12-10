# Tasks

## Delivery graph

| Layer                       | Parent                      | Ownership and estimated authored lines                                                                               | Exit evidence and issue closure                                                                        |
| --------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `bash-job-monitor/proposal` | `master`                    | Proposal, design, delta specs, and tasks, about 500 lines.                                                           | Strict OpenSpec validation and review. Refs #2278.                                                     |
| `bash-job-monitor/bash`     | `bash-job-monitor/proposal` | Bash start and observation, monitor persistence, notice delivery, owner controls, tests and docs, about 3,900 lines. | Pre-exit output and ordinary settlement, negative permission tests, and current-head CI. Closes #2278. |
| `bash-job-monitor/finalize` | `bash-job-monitor/bash`     | Spec synchronization and archive, about 500 lines plus pure moves.                                                   | Strict specs and change validation and archive gates. Refs #2278.                                      |

Use `$gh-stack` to confirm the owning branch and immediate parent. Create no implementation branch before the published proposal has approval. Use `$openspec-apply-change` for the owning layer only. The Bash layer is one cutover: it exposes the tool, observation, and owner controls together. A scheduler with no reachable producer is not a useful merge point. Re-estimate before publication. Keep the isolation and revocation tests in the layer that exposes the feature. Generated schema and API bindings count separately.

## 1. Bash delivery layer

- [x] 1.1 Add owner-scoped monitor and pending notice persistence. Prove with PostgreSQL tests that missing or wrong identity, a same-Owner different Chat, and a mismatched job reference fail closed. Verify the generated migration, forced RLS, and absence of duplicate active monitors.
- [x] 1.2 Add due observation and monitor batch scheduling using the existing durable queue. At the datastore seam, prove restart recovery, atomic cursor and summary commits, stop/expiry fencing, and one shared Chat wake allowance.
- [x] 1.3 Add notice eligibility, normalized Run mode selection, and packaged context rendering. Prove safe-boundary and idle delivery, skip quota and job waits, preserve normal settlement, suppress a queued batch on `read` denial both before and after Run enqueue without blocking ordinary settlement, cap monitor-only final-answer continuations, and show that a host-triggered Run does not supply the next permission mode.
- [x] 1.4 Verify exact context order and text, reserved-delimiter neutralization, and public share/fork exclusion. Prove an ineligible batch cannot ride a settlement wake. Prove that rollback can retire queued monitor Runs and withdraw undelivered monitor items without changing settled jobs or rewriting already-authored context. Run focused API tests and the affected PostgreSQL integration suite.
- [x] 1.5 Register `monitor` and use the pinned Bash job binding to read `GetJob` metadata. Prove positive owner/source admission under the standard gate, including `read-only`; deny a stream or another Chat before making a Machine request. Prove that rearming during expiry or settlement cannot publish a stale baseline.
- [x] 1.6 Verify the live Bash scenario from arming through range batching, cap or reconnect, and normal settlement. Exercise a real Machine job for pre-exit output and run focused API integration tests for cursor advance, a capture cap, and stale-policy rejection before disclosure.
- [x] 1.7 Expose the owner-scoped inspection and stop operations in Session details Jobs. Verify a stale stop ID cannot cancel a later monitor or its job. Verify Owner withdrawal through the existing pending item route. The withdrawn batch must stay suppressed while later progress and ordinary settlement still arrive. Regenerate the API client and prove a second generation is clean. Verify the rendered states and stop action with a focused UI test.
- [x] 1.8 Add the Bash start-and-watch option in the durable start path. Prove that the job binding and zero baseline commit before `CreateJob`, that policy denial even under `bypass`, a full limit, invalid input, or SSH sends no launch request. Hold a real job open until the test captures the actual model request with early text, its stream locator, and a range that starts at zero. Then verify ordinary settlement. Cover known refusal, lost acknowledgement without duplicate launch, confirmation after expiry, and a fast exit with settlement only.
- [x] 1.9 Send bounded excerpts of new output. Prove stdout and stderr text reaches the model without a follow-up read. Cover stderr-only output, clipping without replay, unavailable capture, a protected value split across observations and across a capture gap, and UTF-8 suffix recovery without duplication. Verify that a delayed output read cannot disclose text after expiry or read denial.
- [x] 1.10 Ship the tool descriptions, reference and operator docs, glossary terms, threat model update, and `.changeset/bash-job-monitor.md`. Remove any now-complete roadmap items. Verify `pnpm lint:markdown`, focused tool-description and prompt contract checks, and `git diff --check`.

## 2. Finalize layer

- [x] 2.1 Enter `bash-job-monitor/finalize` with `$gh-stack` before `$openspec-sync-specs` writes. Sync the delta specs and run strict validation of specs and active changes.
- [x] 2.2 Confirm all implementation tasks are complete. Record the published checks, review evidence, and any Owner-approved exception before archive movement.

### Finalize evidence

Leo [approved the proposal revision](https://github.com/usestead/stead/pull/2279#issuecomment-7568465313) `609643da300951f78e25246dbe471f9ecaec8a97`. Its [CI](https://github.com/usestead/stead/actions/runs/48205724703), [CodeRabbit review](https://github.com/usestead/stead/pull/2279#issuecomment-7536691168), and [Codex review](https://github.com/usestead/stead/pull/2279#issuecomment-7552301813) completed with no open threads. Leo merged [#2279](https://github.com/usestead/stead/pull/2279) as `824136224ea40aedf6b9dcd756ca26fa6195995b`.

Leo merged [#2235](https://github.com/usestead/stead/pull/2235) at PR head `16be27348aa52dfe59437dd9e0f9732c4527d600`. All ten implementation tasks were complete. [Checks on that head](https://github.com/usestead/stead/pull/2235/checks) showed 42 passes and two skips. Only the six API mutation shards remained in progress. Leo made mutation optional for this finalization on 2026-12-10. This is not a passing mutation result.

[Codex](https://github.com/usestead/stead/pull/2235#issuecomment-7572959083) completed without findings on `4c973370`, before the rebase. [CodeRabbit](https://github.com/usestead/stead/pull/2235#issuecomment-7552500164) skipped the rebased head after reaching its reviewed-commit limit. GitHub showed zero unresolved threads. Differences on the implementation paths after rebase came from the merged quiet-hours change. The merged tree matches the PR head. Finalize starts from `master` at `5d90bb6f12def0d5c56a8b8505eee2c207ac562e` because both feature layers are merged.

After the readiness tasks pass, use `$openspec-archive-change`, validate the moved record, then publish the finalize draft. Self-review and GitHub review remain PR gates, not task checkboxes.

# Tasks

## Delivery graph

| Layer                       | Parent                      | Ownership and estimated authored lines                                                                               | Exit evidence and issue closure                                                                        |
| --------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `bash-job-monitor/proposal` | `master`                    | Proposal, design, delta specs, and tasks, about 500 lines.                                                           | Strict OpenSpec validation and review. Refs #2278.                                                     |
| `bash-job-monitor/bash`     | `bash-job-monitor/proposal` | Bash start and observation, monitor persistence, notice delivery, owner controls, tests and docs, about 3,700 lines. | Pre-exit output and ordinary settlement, negative permission tests, and current-head CI. Closes #2278. |
| `bash-job-monitor/finalize` | `bash-job-monitor/bash`     | Spec synchronization and archive, about 500 lines plus pure moves.                                                   | Strict specs and change validation and archive gates. Refs #2278.                                      |

Use `$gh-stack` to confirm the owning branch and immediate parent. Create no implementation branch before the published proposal has approval. Use `$openspec-apply-change` for the owning layer only. The Bash layer is one cutover: it exposes the tool, observation, and owner controls together. A scheduler with no reachable producer is not a useful merge point. Re-estimate before publication. Keep the isolation and revocation tests in the layer that exposes the feature. Generated schema and API bindings count separately.

## 1. Bash delivery layer

- [ ] 1.1 Add owner-scoped monitor and pending notice persistence. Prove with PostgreSQL tests that missing or wrong identity, a same-Owner different Chat, and a mismatched job reference fail closed. Verify the generated migration, forced RLS, and absence of duplicate active monitors.
- [ ] 1.2 Add due observation and monitor batch scheduling using the existing durable queue. At the datastore seam, prove restart recovery, atomic cursor and summary commits, stop/expiry fencing, and one shared Chat wake allowance.
- [ ] 1.3 Add notice eligibility, normalized Run mode selection, and packaged context rendering. Prove safe-boundary and idle delivery, skip quota and job waits, preserve normal settlement, suppress a queued batch on `read` denial both before and after Run enqueue without blocking ordinary settlement, cap monitor-only final-answer continuations, and show that a host-triggered Run does not supply the next permission mode.
- [ ] 1.4 Verify exact context order and public share/fork exclusion. Prove an ineligible batch cannot ride a settlement wake. Prove that rollback can retire queued monitor Runs and withdraw undelivered monitor items without changing settled jobs or rewriting already-authored context. Run focused API tests and the affected PostgreSQL integration suite.
- [ ] 1.5 Register `monitor` and use the pinned Bash job binding to read `GetJob` metadata. Prove positive owner/source admission under the standard gate, including `read-only`; deny a stream or another Chat before making a Machine request. Prove that rearming during expiry or settlement cannot publish a stale baseline.
- [ ] 1.6 Verify the live Bash scenario from arming through range batching, cap or reconnect, and normal settlement. Exercise a real Machine job for pre-exit output and run focused API integration tests for cursor advance, a capture cap, and stale-policy rejection before disclosure.
- [ ] 1.7 Expose the owner-scoped inspection and stop operations in Session details Jobs. Verify a stale stop ID cannot cancel a later monitor or its job. Verify Owner withdrawal through the existing pending item route. The withdrawn batch must stay suppressed while later progress and ordinary settlement still arrive. Regenerate the API client and prove a second generation is clean. Verify the rendered states and stop action with a focused UI test.
- [ ] 1.8 Add the Bash start-and-watch option in the durable start path. Prove that the job binding and zero baseline commit before `CreateJob`, that policy denial even under `bypass`, a full limit, invalid input, or SSH sends no launch request. Hold a real job open after early output and verify a delivered range starts at zero before ordinary settlement. Cover known refusal, lost acknowledgement without duplicate launch, confirmation after expiry, and a fast exit with settlement only.
- [ ] 1.9 Ship the tool descriptions, reference and operator docs, glossary terms, threat model update, and `.changeset/bash-job-monitor.md`. Remove any now-complete roadmap items. Verify `pnpm lint:markdown`, focused tool-description and prompt contract checks, and `git diff --check`.

## 2. Finalize layer

- [ ] 2.1 Enter `bash-job-monitor/finalize` with `$gh-stack` before `$openspec-sync-specs` writes. Sync the delta specs and run strict validation of specs and active changes.
- [ ] 2.2 Confirm all implementation tasks are complete and the shipped layer has passed its current-head checks and review gates. Read GitHub evidence and record it once in the finalize commit before archive movement.

After the readiness tasks pass, use `$openspec-archive-change`, validate the moved record, then publish the finalize draft. Self-review and GitHub review remain PR gates, not task checkboxes.

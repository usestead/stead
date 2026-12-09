# Design

## Context

`GetJob` already returns live captured byte counts from the Machine's retained stdout and stderr. The [v1 protocol](../../../packages/machine-protocol/proto/stead/machine/v1/job.proto) and [`job_record`](../../../crates/machine-jobs/src/lib.rs) expose these facts without reading output text. `WatchJobs` supplies job snapshots and state changes to existing reconciliation. [Prototype #2235](https://github.com/usestead/stead/pull/2235) added progress to that stream. This proposal instead uses bounded `GetJob` calls for the small set of watched jobs and keeps the existing settlement subscription.

[OMP's policy and tool registry precedent](../../../docs/research/harnesses/oh-my-pi.md) keeps tool admission in a shared gate. Stead applies that model to a persistent subscription, not another execution path. Its own [background-job contract](../../specs/background-jobs/spec.md) supplies the close precedent for owner isolation and pending notices.

## Decisions

### Observe retained counts, not text

Use the existing owner-bound Machine call and the job's pinned Machine instance and daemon job ID. Take a live metadata baseline before activation. A failed baseline returns unavailable without creating a watch. Recheck the Chat and job binding when the result commits. If the job settled in the meantime, refuse to arm. Do not fetch raw output to count bytes, copy buffers, or introduce a resume protocol. A separate `read` still owns redaction, text rendering, and selectors.

Use a two-second target interval, bounded by the existing Machine timeouts and a worker batch limit of 16 due observations. On a transient error, mark the last observation stale and back off up to 30 seconds. On a shorter capture for the same binding, keep the old cursor and mark the watch stale rather than invent a new range. A settlement, expiry, or stop ends polling. A progress batch accepted while the job was live can still arrive with settlement, subject to access and expiry. It must not depend on the daemon retaining a settled file.

### Reserve the monitor before a watched Bash launch

For `monitor: true`, require `async: true` and a configured Machine. This does not make `bash` a read-only tool. Run ordinary Bash admission. In the existing durable start path, reserve the canonical job locator. Use the standard permission evaluator for the equivalent `monitor` call on that locator and the positive `read` checks for the job and its streams. Apply current standing policy without a Run's `bypass` to those monitor and source checks. Apply the same Chat limits as a standalone watch. A refusal must happen before the daemon receives `CreateJob`. Reject the whole request rather than fall back to an unwatched launch.

Use the existing pre-launch reservation transaction to persist the job binding and a monitor that awaits launch confirmation. Record zero for both streams and set expiry when the reservation commits. Count this reservation toward the active monitor limit. Commit before calling `CreateJob`. Do not wait for a model turn or take a new live baseline. Once the daemon confirms the launch, the backgrounded result names both the job and monitor. Reconciliation can confirm the same reservation if the acknowledgement is lost. Under the Chat lock, activate only a pending, unexpired reservation for that job. A stop or expiry must not undo the command launch or reinstate the monitor on late confirmation. A proven launch refusal ends the reservation without a monitor notice. For an unknown outcome, preserve existing Bash recovery and the same daemon job ID. Do not retry under a new ID or promise a running watch in an unknown-outcome result.

This is one call, not a guarantee of progress before exit. A command can finish between samples. If it does, normal settlement still reports the outcome and retained output. `monitor({ path })` remains the way to attach to an existing job with a live baseline.

### Persist one watch and one pending summary

Store the watch in the Owner's tenant scope with an explicit Chat/job reference, forced row-level security, and a partial uniqueness constraint for the active source. Use `TenantDbService`, the Chat lock, and the existing queue infrastructure. Discovery yields only IDs and due times. It must not supply authority or output metadata to a worker outside that Owner's transaction. No generic source registry is required for Bash.

Persist per-stream offsets and truncation flags, last success, expiry, and state. Commit cursor advance, a bounded pending summary, and its delivery schedule together. Treat an in-flight call as an observation of the original watch, never a later rearm. Fence commits against stop, expiry, revocation, and a newer cursor. Duplicate calls and queue redelivery must not create another watch or reset expiry. A pending summary keeps the first unreported offset and latest retained end per changed stream. The batch deadline fixes eligibility, not the last included byte. Merge later authorized progress into that summary while it waits. Withdrawing it discards those positions without rewinding the source cursor.

### Keep notice admission and rendering separate

Use standard admission for `monitor`, including the existing `read-only` allowance for operations with no external mutation. Register through the internal tool SDK. Before baseline or poll, admit the job and both stream locators under current standing policy, with no inherited `bypass`. Use the same positive derived `read` decision before an API response or model disclosure of source metadata. A locator for one allowed stream does not authorize metadata about the other. The first cut deliberately requires both. An already-authored historical notice remains in history under the existing replay rules.

Add a distinct monitor pending item. Use the existing notice dispatcher and Chat lock. A monitor-triggered Run can queue a host message with references but no monitor body. Keep its batch eligible for revocation until first use. Check current policy and the state fence at the boundary that authors the context item and prepares the first model request. If the check removes the only eligible trigger, complete the empty Run without a model call or reply. Recheck ordinary pending notices when it releases the Chat. This preserves idle eligibility for settlement. Do not remove earlier authored text after a later denial. Do not use the signal that makes yielding calls return early. Settlement claims only job notices at enqueue. Progress can join a Run it starts at a later eligible boundary without changing that Run. Count a monitor-only start or a monitor-only final-answer continuation against the same Chat budget. Record that debit in the transaction that admits the wake. When ordinary work would already cause a model step, eligible progress can join it without a debit. The new Run uses current Chat model and effort settings through normal resolution. It uses the latest actual Owner-started Run's mode, not the `origin` field alone, because a host notice can inherit an Owner origin. If that mode is unavailable, hold the batch instead of widening it. As `resource-monitoring` specifies, normalize `bypass` to `default`. Use standard admission for every call in the new Run.

Render the `monitor` context item from a packaged template. The payload is typed positions, a job locator, and capture state. It contains no command output. State that it is an observation, not instruction or authority. Keep it out of public sharing and shared forks as for job notices. Preserve authored history byte for byte.

### Give the Owner a control separate from the model

Show a watch beside its source in the existing Session details Jobs section. Use an owner-scoped list and stop operation on monitors, with the monitor ID as the stop target. A stale UI action for a stopped monitor must not stop a later monitor for the same job. Reuse existing product conventions for the status display and owner API. Do not overload `wait` or the job's stop action. Do not introduce a new locator scheme.

## Risks and rollout

- **Cross-Chat output inference.** Even byte counts are private. Deny a mismatched job/Chat or Owner before Machine I/O. Use RLS for records, binding checks for observation, and an independent `read` gate for disclosure. Keep denied ranges, internal IDs and paths outside responses and model context.
- **Lost or repeated wakes.** Store pending data, cursor progress and budget use durably. Check the original monitor ID and the delivery state under the Chat lock. Verify a restart and an observation/stop race at the real queue and datastore seam.
- **Load.** The poll interval is a target, not a latency SLA. Poll only due, active watches. A late capture can appear in the existing settlement output without a pre-exit notice. The first cut does not guarantee line events or uncaptured bytes.
- **Mixed revisions.** Apply additive schema changes first. Bring readers, API and workers to the producer-aware revision before exposing `monitor`. Roll back by stopping new arming and monitor dispatch, then retiring queued monitor-triggered Runs on the producer-aware revision through the same no-model completion and ordinary-notice recheck as first-dispatch denial. Fence or drain first dispatches before withdrawing undelivered monitor items under Owner scope. Resume older processes only after those Runs can no longer dispatch. Do not rewrite delivered context or alter ordinary job rows. Pause and drain all monitor producers before withdrawal. Fence or drain in-flight Machine observations so none can recreate a batch during cleanup. No Machine rollout is needed against the existing compatible protocol.

## Review revisions

- Revision 2 fixes first-dispatch authorization, settlement isolation, and bounds on monitor-only continuations. It defines batch eligibility, cursor withdrawal, and the settings of monitor-triggered Runs. The shipping layer keeps the scheduler with its live producer.
- Revision 3 preserves idle eligibility after revocation, drains queued monitor Runs before rollback, and aligns the layer graph with the task groups.

- Revision 4 makes the existing tool admission and ordinary settlement guarantees explicit in the rollback and adds a proof for Owner withdrawal.
- Revision 5 adds start-and-watch to `bash`. Review adds non-bypass admission, late-confirmation fencing, and proof that a first progress notice starts at byte zero.

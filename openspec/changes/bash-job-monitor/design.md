# Design

## Context

`GetJob` already returns live captured byte counts from the Machine's retained stdout and stderr. The [v1 protocol](../../../packages/machine-protocol/proto/stead/machine/v1/job.proto) and [`job_record`](../../../crates/machine-jobs/src/lib.rs) expose these facts without reading output text. `WatchJobs` supplies job snapshots and state changes to existing reconciliation. [Prototype #2235](https://github.com/usestead/stead/pull/2235) added progress to that stream. This proposal instead uses bounded `GetJob` calls for the small set of watched jobs and keeps the existing settlement subscription.

[OMP's policy and tool registry precedent](../../../docs/research/harnesses/oh-my-pi.md) keeps tool admission in a shared gate. Stead applies that model to a persistent subscription, not another execution path. Its own [background-job contract](../../specs/background-jobs/spec.md) supplies the close precedent for owner isolation and pending notices.

## Decisions

### Observe retained counts, not text

Use the existing owner-bound Machine call and the job's pinned Machine instance and daemon job ID. Take a live metadata baseline before activation. A failed baseline returns unavailable without creating a watch. Recheck the Chat and job binding when the result commits. If the job settled in the meantime, refuse to arm. Do not fetch raw output to count bytes, copy buffers, or introduce a resume protocol. A separate `read` still owns redaction, text rendering, and selectors.

Use a two-second target interval, bounded by the existing Machine timeouts and a worker batch limit of 16 due observations. On a transient error, mark the last observation stale and back off up to 30 seconds. On a shorter capture for the same binding, keep the old cursor and mark the watch stale rather than invent a new range. A settlement, expiry, or stop ends polling. A progress batch accepted while the job was live can still arrive with settlement, subject to access and expiry. It must not depend on the daemon retaining a settled file.

### Persist one watch and one pending summary

Store the watch in the Owner's tenant scope with an explicit Chat/job reference, forced row-level security, and a partial uniqueness constraint for the active source. Use `TenantDbService`, the Chat lock, and the existing queue infrastructure. Discovery yields only IDs and due times. It must not supply authority or output metadata to a worker outside that Owner's transaction. No generic source registry is required for Bash.

Persist per-stream offsets and truncation flags, last success, expiry, and state. Commit cursor advance, a bounded pending summary, and its delivery schedule together. Treat an in-flight call as an observation of the original watch, never a later rearm. Fence commits against stop, expiry, revocation, and a newer cursor. Duplicate calls and queue redelivery must not create another watch or reset expiry. A pending summary keeps the first unseen offset and latest retained end per stream. Until it is delivered it can absorb additional progress without appending an event log.

### Keep notice admission and rendering separate

Use standard admission for `monitor`, including the existing `read-only` allowance for operations with no external mutation. Register through the internal tool SDK. Before baseline or poll, admit the job and both stream locators under current standing policy, with no inherited `bypass`. Use the same positive derived `read` decision before an API response or model disclosure of source metadata. A locator for one allowed stream does not authorize metadata about the other. The first cut deliberately requires both. An already-authored historical notice remains in history under the existing replay rules.

Add a distinct monitor pending item. Use the existing notice dispatcher and Chat lock. Before placing a batch in a host message or a Run, recheck source admission and its stop/expiry fence. Do not use the signal that makes yielding calls return early. If a normal job notice or an Owner send starts a Run first, the monitor can join a safe boundary without changing that Run. The monitor budget applies only when monitor delivery starts the new Run. Record that budget debit and enqueue in the same transaction. The new Run uses the latest actual Owner-started Run's mode, not the `origin` field alone, because a host notice can inherit an Owner origin. If that mode is unavailable, hold the batch instead of widening it.

Render the `monitor` context item from a packaged template. The payload is typed positions, a job locator, and capture state. It contains no command output. State that it is an observation, not instruction or authority. Keep it out of public sharing and shared forks as for job notices. Preserve authored history byte for byte.

### Give the Owner a control separate from the model

Show a watch beside its source in the existing Session details Jobs section. Use an owner-scoped list and stop operation on monitors, with the monitor ID as the stop target. A stale UI action for a stopped monitor must not stop a later monitor for the same job. Reuse existing product conventions for the status display and owner API. Do not overload `wait` or the job's stop action. Do not introduce a new locator scheme.

## Risks and rollout

- **Cross-Chat output inference.** Even byte counts are private. Deny a mismatched job/Chat or Owner before Machine I/O. Use RLS for records, binding checks for observation, and an independent `read` gate for disclosure. Keep denied ranges, internal IDs and paths outside responses and model context.
- **Lost or repeated wakes.** Store pending data, cursor progress and budget use durably. Check the original monitor ID and the delivery state under the Chat lock. Verify a restart and an observation/stop race at the real queue and datastore seam.
- **Load.** The poll interval is a target, not a latency SLA. Poll only due, active watches. A late capture can appear in the existing settlement output without a pre-exit notice. The first cut does not guarantee line events or uncaptured bytes.
- **Mixed revisions.** Apply additive schema changes first. Bring readers, API and workers to the producer-aware revision before exposing `monitor`. Roll back by stopping new arming and monitor dispatch, then withdrawing undelivered monitor items under owner scope before older processes resume. Do not rewrite delivered context or alter ordinary job rows. No Machine rollout is needed against the existing compatible protocol.

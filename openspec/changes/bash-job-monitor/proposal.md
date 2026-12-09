# Proposal

## Why

Stead can read a live Bash job or receive its settlement notice. It cannot wake a Chat when the job reports progress before exit. [Draft #2235](https://github.com/usestead/stead/pull/2235) proves that a pre-exit notice is useful. Its experimental arguments and delivery rules are not the product contract.

## What changes

- Add `monitor({ path })` for an existing Bash background job's `job://` locator. Return the initial observation without a wake. Let the Owner inspect and stop the monitor independently of the job.
- Keep monitors in the Chat after the creating Run ends. Give each a deadline. Batch new captured output and cap automatic Runs across the Chat.
- Reuse the standard tool and derived `read` permission checks. Check current authority before observation and disclosure. Apply the latest Owner-started Run's mode to automatic wakes, except that `bypass` becomes `default`.
- Keep normal job settlement notices, cancellation, and `wait` intact. A monitor notice reports output positions, not output text or instructions.

## Capabilities

### New capabilities

- `resource-monitoring`: Chat-owned monitors, permissions and delivery, with Bash progress as the only source.

### Modified capabilities

- `background-jobs`: Keep settlement-triggered Runs independent of monitor progress eligibility.
- `run-steering`: Admit a distinct monitor producer to the existing pending notice path. Preserve normal job notices and prevent progress from interrupting a call.
- `context-injection`: Fix the position of monitor notices in newly authored context. Preserve historical part order.

## Impact

- API and worker: tool admission, owner-scoped monitor records, bounded observation work, notice delivery, and model context.
- Web: inspect and stop a monitor beside its job in Session details. Preserve existing job controls.
- Machine: reuse existing job metadata and output reads. No Machine protocol change or dependency is proposed.

## Scope and evidence

[Issue #2278](https://github.com/usestead/stead/issues/2278) owns delivery. The [lifecycle resolution](https://github.com/usestead/stead/issues/2266#issuecomment-7536244670) owns the agreed behavior. The proposed timing defaults and controls in this change are first-cut choices for review, not measured targets.

Show a pre-exit notice and ordinary settlement for the same job. Show that another Chat cannot inspect, stop, or learn output metadata about the job or its monitor. Show that a policy denial between observation and delivery suppresses queued progress.

GitHub, credentials, workflow triggering, arbitrary command watchers, and a public plugin interface are out of scope.

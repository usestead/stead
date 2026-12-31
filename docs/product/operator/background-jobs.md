---
summary: "Enable and bound host bash jobs, stop them through owner controls, and understand daemon shutdown"
read_when:
  - you need to configure the lifetime or concurrency of background commands
  - you need to stop a job or deploy a Machine daemon that hosts jobs
behavior:
  - ../reference/tools/bash.md
  - ../reference/tools/monitor.md
  - ../reference/locators/job.md
  - ../reference/mutation-recovery.md
---

# Background jobs

## Enable host execution

Configure `machines.default`, keep `bash` offered, and admit the command through
its permission group as described in [native files](native-files.md). The same
permissions apply to a background command; `async` grants no extra authority.
A host command with `async: true` returns a `job://bash-<n>` locator while the
command continues. SSH and Machine commands reject background fields, including
an omitted working directory in a Machine Workspace.

## Bound jobs

```jsonc
{
  "tools": {
    "bash": { "backgroundAfterSeconds": 120 },
    "jobs": { "maxSeconds": 7200, "allowUnlimited": false },
  },
}
```

`tools.bash.backgroundAfterSeconds` (default 120) is how long a foreground
host command runs before it moves to the background. The lesser of it and
`tools.callTimeoutSeconds` applies. The move never stops the command. A failed
move stops it. If the database takes longer to settle a move, the Run waits for
its authoritative result. SSH and Machine commands do not move.

`tools.jobs.maxSeconds` is measured from command start. It defaults to 7,200
seconds and accepts an integer of at least 60 or a whole-value interpolation
token. The model cannot provide a different duration. The daemon stops a job at
its deadline; the state is `timed_out` only after proof that its process group is
empty, and `lost` when that proof fails.

`tools.jobs.allowUnlimited` defaults to `false`. Set it to `true` only when a
model may start jobs with no lifetime. An `unlimited: true` command is refused
before spawn when this setting is false. Change configuration by restarting
every API and worker process on the same file.

## Read, wait for, and stop work

The model stops jobs with the [`stop`](../reference/tools/stop.md) tool. It needs
`stop` offered beside `bash`, and its own `stop` group in
`tools.permissions`; the recommended portable map allows it. A `read-only` Run
refuses it.

The [`wait`](../reference/tools/wait.md) tool accepts 1–16 record locators from
the current Chat and an optional timeout from 1 to 3,600 seconds (default one
hour). Add its own `wait` permission group to
`tools.permissions`. It returns on the first settlement, timeout, or
interruption; jobs continue running after the wait ends.

The [job locator](../reference/locators/job.md) exposes the durable record and
stored stdout and stderr. The daemon keeps output on the Machine while a job
runs. At settlement the hub stores output as an artifact, capped by
`tools.artifacts.maxBytes`. A stream above that cap is truncated. If the daemon
cannot return output or artifact storage fails, settled output is unavailable.

In the Chat, open Session details and select Jobs to inspect live and settled
jobs. Live jobs appear first. Stop requests cancellation of that job; Stop all
appears when at least two jobs are live. Both work after the starting Run ends.
The composer's Stop remains separate and cancels only the Run.

The owner lists jobs with `GET /api/v1/chats/:chatId/jobs` and requests a stop
with `PATCH /api/v1/chats/:chatId/jobs/:jobId` and body
`{"state":"cancelled"}`. The response may still show `running`: it records a
request, and the daemon proves termination before settlement. Deleting the Chat
also stops its jobs.

## Monitor Bash progress

Keep `monitor` offered and admit the job locator in its `tools.permissions`
group. Grant positive `read` permission for the bare job locator and both the
`/stdout` and `/stderr` locators. A Run's bypass does not grant standing access.
The worker checks those permissions again before it sends output to the model.

Use the Jobs section in Session details, or `GET /api/v1/chats/:chatId/monitors`,
to inspect the latest monitor for each source. Each item carries its
`sourceKind`, `staleReason`, `staleSince`, and the last gap. Cancel a watch with
`DELETE /api/v1/chats/:chatId/monitors/:monitorId`. This leaves the job
running. Once source access is denied, inspection shows only the ID and reason.
A Bash monitor takes `durationSeconds` from 1 through 7200, with a default of 1800. Every source in a Chat counts toward the same limit of eight active
monitors.

The monitor migration replaces `bash_monitors` with `monitors` and
`bash_monitor_cursors`, and deletes every pending monitor notice. It loses all
monitors, because the product has not launched and monitors last at most two
hours. A running job keeps running and settles normally, and the monitor of an
active job ends.

Upgrade in this order, because an old worker that settles a Bash job writes to
the dropped table:

1. Stop every API and worker process of the old revision.
2. Back up the database.
3. Apply the migration.
4. Start the new revision.

No new Machine protocol is required. Upgrade all processes before enabling
`monitor`.

The migrator runs forward only. To roll back, stop every process, restore the
backup from step 2, and start the old revision. The restore loses every write
after that backup: new Chats, new messages and Runs in existing Chats, and every
other owner change. Prefer a forward fix when the new revision is only faulty.
A smaller step is to disable `monitor` in `tools.permissions` and restart, which
stops new watches without touching the data.

Inspect the monitors in Jobs. The `denied` state means the monitor is already
stopped. Use **Stop monitor** only where the control is still available.
Do not rewrite context already sent to a model.

## Runtime boundary

Each winning job settlement creates one pending notice in the same transaction,
including a `lost` settlement found on touch. A notice joins pending `steer` and
`interrupt` items at the next ordered boundary of the currently executing Run;
only that Run receives the signal. A notice-only boundary delivery creates a
host trigger with user role, no sender, and no stored content. (The trigger of a
[schedule](../reference/tools/schedule.md) stores its instruction.) Its job context
is authored at dispatch, not saved in the trigger row. See the
[job locator](../reference/locators/job.md#pending-notices) and
[stop tool](../reference/tools/stop.md#behavior) for the reference contract.

An idle, unarchived Chat whose latest Run completed can start a host Run when a
job succeeds, fails, or times out. Settlement, the empty host trigger, Run,
notice attachment, and first queue job commit together. Pending notices share
that Run; the first pending notice supplies its model, effort, and permission
mode. If those settings are no longer available, the notices stay pending.

A lost or cancelled job starts no Run. After a Run is cancelled, fails, or
expires, its pending job notices normally wait for the next eligible Run.
An idle monitor Run that fails or expires before its first target request does
not block ordinary settlement if the owner did not request cancellation.
An owner send, queue promotion, or mode change adopts pending notices at
admission, including lost and cancelled results. A follow-up receives pending
notices at its first step boundary. A Run that ends before dispatch returns
its notices to pending. Continue can answer a host trigger after a failed host
Run. The `wait` tool returns settlement details or the exact running-job notice
promise when an early end leaves jobs running.

Host-history privacy and model-order handling are available for stored host
rows. Owner-history responses identify them with `host: true`; ordinary owner,
assistant, tool and checkpoint rows carry `host: false`. Host rows remain
excluded from title, preview, recency, public projection, and shared forks.

## Deploy the Machine daemon

The Machine daemon owns host jobs. It accepts at most 32 running jobs by
default. Each job's stdout and stderr stream is capped at 64 MiB on the daemon.
These limits are configured in the Machine's `config.toml`; see
[Machines](machines.md#machine-limits). At startup, the daemon marks unfinished
jobs `lost` without replaying their commands. Captured output stays on the
Machine.

The daemon stores job output on the Machine. At settlement, the hub stores
available output as an artifact capped by `tools.artifacts.maxBytes`. Output
above that limit is truncated. If the daemon cannot return output, settled
output is unavailable.

A completed, failed, or cancelled starting Run does not stop its jobs.
Settlement is stored independently; host startup follows the idle-Chat rules
above. Read the job record or use the owner jobs API to inspect its terminal
state.

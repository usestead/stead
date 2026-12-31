# Design

## Context

The daemon starts `setsid bash -c <command>` with two pipes. Its tasks copy the output to files, watch the
lifetime, kill the process group, and write `status.json`. Everything that knows about the job is in the
memory of the daemon. The kernel gives an exit status only to the parent, so nothing can recover it later.

| Way to keep a job                | Exit status after a restart | Needs                     |
| -------------------------------- | --------------------------- | ------------------------- |
| Detach the command only          | none                        | nothing                   |
| **A runner for each job**        | the runner writes it        | nothing                   |
| A `systemd` service for each job | while the unit remains      | a user manager with D-Bus |
| `tmux` for each job              | while the pane is kept      | `tmux`                    |

The table is from the probes of [#1909](https://github.com/usestead/stead/issues/1909), which settled on the
runner. It needs no dependency, and it works where no user manager runs, such as in a container.

## Goals / Non-Goals

**Goals:** a job outlives its daemon, its result is the real one, and an upgrade of the daemon does not wait
for the jobs.

**Non-Goals:** a job that outlives its Machine, and a supervisor for the daemon itself.

## Decisions

### D1. The runner owns the job, and the daemon reads

`stead-machine run-job` is a hidden command. The daemon starts it from its own executable for each job, and
gives it the start as JSON on stdin: the command, the directory, the environment, the lifetime, and the output
ceiling. Nothing of it is in the arguments, where each process of the computer could read it.

The runner starts a session of its own, starts `bash` in a new process group, and writes `job.json`. It then
answers with one line on stdout: started, or the reason for a refusal. The daemon waits 10 seconds for it.

After that the runner does what the tasks of the daemon do today: copy the output with its ceiling, enforce the
lifetime, prove that the group is empty, and write `status.json`. The daemon keeps no second copy of this code.
It reads the files, also for the sizes and the ceiling marks of a running job.

The issue asks for a double fork. A session of its own is enough: the daemon reaps a runner that ends before
it, and the kernel gives a runner that outlives it to another parent.

### D2. A lock says whether a runner is alive

The runner holds an exclusive `flock` on `runner.lock` in the directory of the job until it ends. The command
does not inherit the descriptor. The kernel releases the lock at each end of the process, also after a
`SIGKILL`, so a daemon never has to compare a process id, a start time, and a boot id.

The daemon waits for the end of a runner by taking the lock in a blocking thread. That works the same for a
runner that this daemon started and for one that it found.

At its start the daemon looks at each directory without `status.json`:

| `runner.lock`                 | Boot id  | The job                               |
| ----------------------------- | -------- | ------------------------------------- |
| held                          | any      | stays `running`, and the daemon waits |
| free, `status.json` now there | any      | settles with it                       |
| free                          | the same | `lost`, `runner_gone`                 |
| missing                       | the same | `lost`, `daemon_restarted`            |
| free or missing               | another  | `lost`, `machine_rebooted`            |

It reads `status.json` again after it took the lock, because the runner writes it before it releases the lock.

### D3. The first result wins

`status.json` is made with a hard link from a complete temporary file, which fails when the name exists. The
runner writes it, and the daemon writes it only when no runner is left or a stop was not proved. A result that a
hub could read thus never changes.

### D4. A stop goes to the runner

The daemon opens a `pidfd` for the runner, checks that the lock is still held, and sends `SIGTERM` through it.
The descriptor cannot name another process later. The runner kills the process group of the job.

The runner is a child subreaper, so a process that left the group with `setsid` comes back to the runner when
its parent ends. After the group is empty, the runner kills its other children until none is left. Today such a
process survives a stop.

`cancelled` then says that the group is empty and the runner has no child. When that is not true after the stop
budget, the result is `lost` with `cancel_unproved`, as today. When the runner does not answer the stop within
one second, the daemon writes that result.

A normal end of the command does not touch a process that left the group on purpose. It goes on without the
runner, as today.

### D5. `runner_gone` is a cause of its own

When the runner alone is killed, for example for memory, its command can go on. `daemon_restarted` would be
false, and the text for the model says what to check. The enum of the protocol gets one more value. The issue
wanted no change of the protocol, but a wrong cause is worse, and an older hub reads an unknown value as
`daemon_restarted`.

The daemon does not kill the process group of such a job. The group id can belong to another process by then.

### D6. `attach` replaces a busy daemon

`attach` replaces an outdated daemon when each running job has a held `runner.lock`. It reads the directories,
because the old daemon cannot say it. A foreground command goes on: its connection drops, and it becomes a
background job, as [bash-execution](../../specs/bash-execution/spec.md) says for a dropped connection. File
calls and MCP sessions end as they do today at a replacement.

A daemon from before this change has no runner, so `attach` keeps it until its jobs end.

### D7. What a later runner must understand

A runner can be older than the daemon that takes it over. Between them are only the files, the lock, and
`SIGTERM`. A daemon must read the files of each older version. A new field is optional.

## Risks / Trade-offs

- **One more process for each job.** It is the same binary, with one thread for the work. A measurement of its
  memory is part of the tasks.
- **A manager that kills the whole session or container** ends the runner too. The job is then `lost`. A user
  service needs `KillMode=process`, and the operator page says so.
- **The disk is full.** The runner cannot write `status.json`. It ends, and the job is `lost`.
- **Threats.** The environment of a job can hold secrets: it goes through a pipe and into no file, as today. The
  directory has the mode 0700. Another process of the same account can send a signal to a runner or write its
  files, as it can to the daemon today.

## Open Questions

None. A probe on WSL2 with kernel 6.18 confirmed the two facts that the design relies on. The lock was free after a
`SIGKILL` of the runner while a detached process of its command lived. That process had come to the runner as a
child when its parent ended.

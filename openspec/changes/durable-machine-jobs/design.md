# Design

## Context

The daemon starts `setsid bash -c <command>` with two pipes. Its tasks copy the output to files, watch the
lifetime, kill the process group, and write `status.json`. Everything that knows about the job is in the
memory of the daemon. The kernel gives an exit status only to the parent, so nothing can recover it later.

| Way to keep a job                | Exit status after a restart | Needs                     |
| -------------------------------- | --------------------------- | ------------------------- |
| Detach the command only          | none                        | nothing                   |
| **A supervisor for each job**    | the supervisor writes it    | nothing                   |
| A `systemd` service for each job | while the unit remains      | a user manager with D-Bus |
| `tmux` for each job              | while the pane is kept      | `tmux`                    |

The table is from the probes of [#1909](https://github.com/usestead/stead/issues/1909), which settled on this
way. It needs no dependency, and it works where no user manager runs, such as in a container.

## Goals / Non-Goals

**Goals:** a job outlives its daemon, its result is the real one, and an upgrade of the daemon does not wait
for the jobs.

**Non-Goals:** a job that outlives its Machine, a stop that reaches more than the process group, and a
supervisor for the daemon itself.

## Decisions

### D1. The supervisor owns the job, and the daemon reads

`stead-machine supervise-job` is a hidden command. For each job the daemon first makes the directory with the two output files, `supervisor.lock`, the named pipe
`control`, and `job.json`. That file is the last one, so a directory without it is not a job. It then starts the supervisor
and writes the command, the environment, the lifetime, and the output ceiling as JSON to its stdin. Nothing of
it is in the arguments, where each process of the computer could read it.

The supervisor starts a session of its own, opens `control`, takes the lock, and starts `bash` in a new process group. It then
does what the tasks of the daemon do today: copy the output with its ceiling, enforce the lifetime, prove that
the group is empty, and write `status.json`. The daemon keeps no second copy of this code. It reads the files,
also for the sizes and the ceiling marks of a running job.

The supervisor answers with one line on stdout: started, or why `bash` did not start. After a refusal the daemon
removes the directory. When no answer comes in 10 seconds, the job stays `running`, and the lock decides what
becomes of it. The daemon does not hold its table of jobs while it waits. A second start with the same job id waits for the first
answer.

On Linux the daemon starts `/proc/self/exe`. After an upgrade the path of the binary names another file or
none, and a probe showed that a start by path then fails.

The command shares the session of its supervisor and has a process group of its own. `setsid bash` gave it a session
of its own, but `setsid` starts also when there is no `bash`, and the start then looks successful.

The issue asks for a double fork. A session of its own is enough: the daemon reaps a supervisor that ends
before it, and the kernel gives one that outlives it to another parent.

### D2. A lock says whether a supervisor is alive

The supervisor holds an exclusive `flock` on `supervisor.lock` until it ends. The command does not inherit the
descriptor. The kernel releases the lock at each end of the process, also after a `SIGKILL`, so a daemon never
has to compare a process id, a start time, and a boot id.

A daemon only ever takes the lock as shared. Its own waiter can then not look like a supervisor to another
check. It waits for the end of a supervisor in a thread of its own, outside the runtime. A thread of the runtime would hold up each shutdown of the daemon for five seconds. It starts to wait only after the
answer of the supervisor, the end of its stdout, or the 10 seconds. Before that, a free lock says nothing.

At its start the daemon looks at each directory with `job.json` and without `status.json`:

| `supervisor.lock`           | The job                                                               |
| --------------------------- | --------------------------------------------------------------------- |
| held                        | stays `running`, and the daemon waits for the lock                    |
| free, and a result is there | settles with that result                                              |
| free, and no result         | `lost`: `machine_rebooted` with another boot id, else without a cause |
| missing                     | `lost`: `machine_rebooted` or `daemon_restarted`, as today            |

It looks for the result after it took the lock, because the supervisor writes it before it releases the lock.

A daemon can end between the directory and the lock. The next one then writes `lost` while it holds the shared
lock. The supervisor waits for its lock. It starts the command only when there is no result and `job.json` is still there,
checked in that order. A delete removes `job.json` first, so a job that the installation deleted never starts.

### D3. The first result wins

`status.json` is made with a hard link from a complete temporary file, which fails when the name exists. The
supervisor writes it. The daemon writes it only when no supervisor is left or a stop was not proved. A result that
a hub could read thus never changes.

### D4. A stop goes through the named pipe

A stop is one byte in `control`. The supervisor opens the pipe for reading and writing, so it never sees an end of
file. It reads the pipe, kills the process group, and proves that it is
empty. A probe showed the cases: without a supervisor the open fails at once, a second stop does nothing, and
the command does not inherit the pipe.

The daemon opens the pipe without blocking. A full pipe holds a stop already, and that counts as delivered. A failed
open or write is tried again until the second below ends or the job has a result. A free lock does not end the
tries, because a supervisor that starts does not have it yet. The supervisor looks for a stop immediately before it
starts the command, and then writes `cancelled` without a start. That read is the boundary: a stop that is in the
pipe by then prevents the command, and a later one kills it. The answer to a stop does not say which one happened.

There is no process id and no signal in it, so a stop cannot reach another process. `SIGTERM` keeps its normal
meaning. A shutdown of the computer sends it too, and a supervisor that wrote `cancelled` for it would claim a
stop that nobody asked for.

The result of a stop is that of today: `cancelled` after the proof, else `lost` with `cancel_unproved`. When the
supervisor does not write a result within one second, the daemon writes the second one. A stop that arrives after
the command ended changes nothing.

### D5. A `lost` job without a cause

When the supervisor alone is killed, for example for memory, its command can go on without a lifetime and without
anyone who reads its output. The deletion of a Chat would take the `lost` job for a stopped one. The daemon thus
ends the command.

The supervisor makes `process.json` before it starts the command, and then writes the process id of the command and
its start time into it. The daemon kills the process group only when the leader still has this start time, because
the id can belong to another process by then. An empty group needs no kill. When the group is not proved empty, or
when nobody recorded the process, the job is `lost` with `cancel_unproved`. That cause already keeps a Chat from a
deletion.

The same holds after an unproved stop. The result stays, but the daemon still waits for the end of the supervisor,
and then it ends the command.

After the proof the job is `lost` without a cause. `daemon_restarted` would be false. The protocol already has the value "unspecified", which today no daemon sends for a `lost` job. The API
gets a text for it: the job ended without a result, and the reason is not known. A new value would raise the
protocol version, and each hub and daemon would need the upgrade at the same time.

The start time is the only place where a process id has a meaning. It decides about a kill, and never about
whether a supervisor is alive.

### D6. `attach` replaces a busy daemon

`attach` asks the old daemon for its running jobs, as today. It replaces the daemon when `supervisor.lock` of each
of them is held. A foreground command that was confirmed becomes a background job, as
[bash-execution](../../specs/bash-execution/spec.md) says for a dropped connection. A start that was not
confirmed gives an unknown outcome. File calls and MCP sessions end as they do today at a replacement.

Two hubs with different builds on one account replace each other's daemon at each `attach`. A running job
hides that today. The operator page says to give both the same build.

### D7. What a later daemon must understand

A supervisor can be older than the daemon that takes it over. Between them are only the files, the lock, and the
pipe. A daemon must read the files of each older version. A new field is optional.

A daemon from before the supervisors cannot take a job over. It does not list the job, and the command goes on until
its lifetime ends. An operator thus lets the jobs end, or stops them, before a rollback. The operator page says so.

When the installation deletes a `lost` job whose supervisor still runs, the directory goes away. The supervisor
cannot write a result then, and it ends with its command.

### D8. What a stop does not reach

The issue wants a stop to reach everything that the supervisor holds. As the parent of each process that lost its own,
a supervisor could end them all. A command can start a daemon that others use, for example with `attach`, a build
server, or a shared SSH connection. Such a stop would end it, and with the Machine daemon also the jobs of other
owners. A stop thus reaches the process group, as
[bash-execution](../../specs/bash-execution/spec.md) says today.

## Risks / Trade-offs

- **One more process for each job,** also for a short foreground command. The binary starts in about 1.2 ms, and
  its peak was 14 MB as measured today. The real supervisor, measured with a debug build on WSL2: 4.1 ms from its
  start to its answer, where `setsid bash` starts in 0.7 ms. A run of `true` takes 11.2 ms instead of 2.9 ms. The
  supervisor has one thread and 13 MB resident, of which 1.6 MB is not backed by the binary.
- **A manager that ends the whole control group** ends the supervisor too: a container, a `systemd` service with
  the default `KillMode`, or a login session with `KillUserProcesses`. The job is then `lost`. The operator page
  names the settings.
- **The disk is full.** The supervisor cannot write the result. It ends, and the job is `lost`.
- **Linux only.** Other systems have only stubs in the job code today, and this does not change.
- **Threats.** The environment of a job can hold secrets: it goes through a pipe and into no file, as today. The
  directory has the mode 0700. Another process of the same account can write to `control` or to the files, as it
  can send a signal to the job today.

## Open Questions

None. Probes on WSL2 with kernel 6.18 confirmed the lock after a `SIGKILL` and the pipe.

# Proposal

## Why

A background job is a child of the Machine daemon. When the daemon ends, for a crash or an upgrade, the job
loses its pipes and its exit status, and Stead settles it as `lost`. A build or a test run of an hour is then
gone, although its processes can still be alive. `attach` thus keeps an outdated daemon for as long as one job
runs, and a Machine that is always busy never gets its upgrade.

## What Changes

- Each job gets a **job supervisor**: a process of the same binary that starts the command, records its output,
  enforces its lifetime, and writes its result. It does not end with the daemon.
- A daemon that starts takes over each job whose supervisor is alive. The job stays `running`, and later
  settles with its real result. A job that ended while no daemon ran settles with the result that its
  supervisor wrote.
- `attach` replaces an outdated daemon also while jobs run, when each of them has a live supervisor.

## Non-goals

- A stop that ends processes which left the process group of the job. They survive it, as today. A supervisor
  that kills all its descendants could end a daemon that a job started, and with it the jobs of other owners.
- A job that survives a reboot of its Machine. It settles as `lost`, as today.
- cgroups, systemd units, and a limit for the memory or the CPU of a job.
- MCP sessions that survive a daemon restart.
- A sandbox for a job. The supervisor is the place where one can be added later.

## Assumptions

- Leo delegated contract decisions on 2026-12-31 and asked not to be consulted.
  [#1946](https://github.com/usestead/stead/issues/1946) holds the earlier ones, and the design names each
  place where it departs from them.
- The probes of [#1909](https://github.com/usestead/stead/issues/1909) ran on WSL2 with kernel 6.18. They show
  that a later process cannot read the exit status of a job that it did not start.

## Capabilities

### Modified Capabilities

- `machine-daemon`: the supervisor of a job, the takeover after a restart, the running-job limit, and the
  replacement of an outdated daemon.
- `background-jobs`: which daemon restart loses a job.

## Impact

- `crates/machine-jobs` and `apps/machine`: the supervisor, the takeover, and `attach`. The protocol does not
  change, so a hub and a daemon need no common upgrade.
- `apps/api`: the text for a `lost` job without a cause.
- Documentation: the operator page of the Machines, the locator page of the jobs, the threat model, and the
  glossary.
- An upgrade from a daemon without supervisors: `attach` keeps that daemon until its jobs end, as today.

# Bash execution delta

## ADDED Requirements

### Requirement: A watched Bash start checks standing access

Stead MUST require `monitor` admission and positive `read` admission for the job and its streams before a watched Bash launch. It MUST check them under current policy without the Run's `bypass`. Standard Bash admission still applies.

#### Scenario: Bash bypass does not grant monitor access

- **WHEN** `bypass` admits Bash and standing policy denies `monitor` or a job stream
- **THEN** Stead refuses the combined call and sends no `CreateJob` request

### Requirement: Bash can start a job with its monitor

`bash` MUST accept the optional boolean `monitor`. A call with `monitor: true` MUST use `async: true` on a configured Machine. Before launch, Stead MUST admit `bash`, `monitor`, and source access. It MUST reserve the job and its monitor together before the Machine call. The watch MUST start with zero captured bytes in each stream. Stead MUST NOT start the command if it cannot admit and reserve the monitor.

#### Scenario: A combined start reports the first captured bytes

- **WHEN** the job from an admitted `bash` call with `async: true` and `monitor: true` writes stdout before the Machine confirms launch
- **AND** the job is live at its first observation
- **THEN** the first delivered progress notice starts each changed stream range at zero
- **AND** Stead does not take a new baseline after launch

#### Scenario: Denied monitoring refuses the whole launch

- **WHEN** `bash` is permitted but `monitor`, source access, or the Chat monitor limit refuses the watch
- **THEN** Stead refuses the combined call and sends no `CreateJob` request

#### Scenario: Unsupported combination starts no process

- **WHEN** `monitor: true` has no `async: true`, or `cwd` resolves to standalone `ssh://`
- **THEN** Stead rejects the request before a process starts

#### Scenario: Bash without a monitor flag keeps its behavior

- **WHEN** an admitted `bash` call omits `monitor` or sets it to `false`
- **THEN** the call uses its normal Bash behavior and creates no monitor

## MODIFIED Requirements

### Requirement: Alpha host bash uses the native executor gate

Stead MUST make an offered `bash` tool available to the model. It MUST NOT offer `bash` without `machines.default`. It MUST NOT offer `bash` if `tools.permissions.bash` is `false` or its group rejects the whole tool. A missing `machines.default` MUST NOT fail startup. The model supplies shell text, an optional command directory, and optional additional environment variables. It can supply `async`, `unlimited`, and `monitor` as this capability and `background-jobs` specify. The command runs as `bash -c` with the OS user of its Machine.

When a Workspace is entered, an omitted `cwd` MUST use the Workspace root. A relative `cwd` MUST resolve from that root as POSIX `path.posix.resolve` does. It MUST keep a trailing separator. The Machine MUST receive the exact projected absolute path with that separator. Projection MUST NOT resolve real paths. The OS follows symbolic links inside the projected path as for any absolute path.

For this requirement, a relative value does not start with `/` and has no `scheme:` prefix that the shared locator parser knows (case-insensitive `scheme://`). An unknown scheme MUST stay `invalid_path`, and the tool MUST NOT treat it as a relative directory. `..` can resolve outside the root. An absolute `cwd` MUST stay absolute, on the current Machine. Without an entered Workspace, the command MUST run on the current Machine, and an omitted `cwd` MUST keep the default directory behavior of that Machine.

Each call MUST start a new process. A directory override, a variable, or a shell state of one call MUST NOT persist to the next call. The tool description MUST state this. It MUST state that an omitted `cwd` uses the Workspace root while a Workspace is entered, and the default directory of the current Machine otherwise.

It MUST state that a relative `cwd` resolves from the Workspace root without confinement. Workspace path resolution MUST NOT perform shell expansion on the submitted `cwd`. The model MUST NOT select a network mode or a permission mode, and it MUST NOT replace a base environment variable. The model selects a Machine only through `cwd`.

Bounded output, input, duration, and process limits MUST still apply. This alpha path is explicit Machine authority, not multi-tenant isolation. A later managed Sandbox and a separate permission proposal can make isolation and approval stronger without a change to the command and result contract.

#### Scenario: Missing native executor omits bash

- **WHEN** `machines.default` is absent
- **THEN** startup succeeds and `bash` is not offered
- **AND** no process starts

#### Scenario: A denied bash is not offered

- **WHEN** `tools.permissions.bash` is `false`
- **THEN** bash is not advertised and not executed, in every permission mode

#### Scenario: Model cannot widen execution

- **WHEN** command arguments carry a key other than the declared `command`, `cwd`, `env`, `async`, `unlimited`, and `monitor`
- **THEN** the call is refused as invalid input before it reaches a Machine
- **AND** no process starts

#### Scenario: Base environment cannot be replaced

- **WHEN** `env` names a base environment variable, `PATH` included
- **THEN** the tool rejects the call before the attempt is recorded
- **AND** the result names the key that collides

#### Scenario: Shell text runs via bash -c

- **WHEN** the model calls `bash` with shell text
- **THEN** the Machine runs that text as `bash -c`
- **AND** the model does not pick a different configured tool basename

#### Scenario: Working directory is per call

- **WHEN** no Workspace is entered and the model supplies a `cwd` that resolves to a directory that exists on the current Machine
- **THEN** that command runs in that directory
- **AND** the next call without `cwd` runs in the default directory of the current Machine

#### Scenario: Unusable working directory does not run the command

- **WHEN** the supplied `cwd` does not resolve to a directory that the Machine can enter
- **THEN** no process starts and no attempt is recorded
- **AND** the result identifies the unusable value and states that the submitted `cwd` was not shell-expanded
- **AND** the result states how to list or create the directory

#### Scenario: Spawn failure after the attempt is recorded

- **WHEN** the attempt is recorded and the process still fails to start
- **THEN** the recorded result of the attempt is a known refusal, never `outcome_unknown`
- **AND** the Run continues

#### Scenario: Child environment is declared, not inherited

- **WHEN** a command prints its environment
- **THEN** the initial environment of the child holds exactly the declared base variables and the additions of the call
- **AND** that initial environment holds no unlisted variable of the Stead process and no Stead credential
- **AND** Bash, its launcher, or the runtime can add variables such as `PWD`, `SHLVL`, and `_` before the command prints its environment

#### Scenario: Omitted working directory uses the Workspace root

- **WHEN** a Workspace with root `machine://devl/work/project` is entered and the model calls `bash` without `cwd`
- **THEN** the command runs on `devl` in `/work/project`

#### Scenario: Relative working directory resolves from the Workspace root

- **WHEN** a Workspace with root `machine://devl/work/project` is entered and the model calls `bash` first with `cwd: "packages/api"` and then with `cwd: "../shared"`
- **THEN** the first command runs in `/work/project/packages/api`
- **AND** the second command runs in `/work/shared`, outside the Workspace root

#### Scenario: Workspace working directory preserves a trailing separator

- **WHEN** a Workspace with root `machine://devl/work/project` is entered and the model calls `bash` with `cwd: "packages/api/"`
- **THEN** the Machine receives `/work/project/packages/api/` exactly, with the trailing separator
- **AND** the command runs in that directory

#### Scenario: Unknown working-directory scheme is invalid

- **WHEN** a Workspace is entered and the model calls `bash` with `cwd: "vault://notes"`
- **THEN** the tool returns `invalid_path`
- **AND** no process starts, and no filesystem probe treats the value as a relative directory

#### Scenario: The background fields are accepted

- **WHEN** the model calls `bash` with `command` and `async: true`
- **THEN** the call passes input validation

### Requirement: The backgrounded result tells the model what follows

A `backgrounded` result MUST hold the job locator, elapsed time, and cause: `async`, `time`, `message`, or `disconnect`. It MUST tell the model: "The command continues in the background as `<locator>`. You get a notice when it settles. Do not poll it." For cause `message`, it MUST first say: "Moved to the background to handle an incoming message." For a confirmed start with `monitor: true`, the result MUST also identify its monitor, state, and expiry. If Stead already knows that the watched job settled, it MUST report settlement instead of stating that the command continues.

#### Scenario: A steer names its cause

- **WHEN** a steer moves a foreground command to the background
- **THEN** the result holds the cause `message`, and its text starts with the fixed sentence for that cause

#### Scenario: An asynchronous Bash start names its monitor

- **WHEN** a configured Machine accepts a `bash` call with `async: true` and `monitor: true`
- **THEN** the result holds the job locator, the monitor ID, and the monitor expiry
- **AND** ordinary job settlement still gives its normal notice

#### Scenario: A watched command exits before observation

- **WHEN** a watched job settles before Stead observes any live growth
- **THEN** Stead delivers no progress notice for that job
- **AND** ordinary settlement reports the outcome and retained output under its normal rules

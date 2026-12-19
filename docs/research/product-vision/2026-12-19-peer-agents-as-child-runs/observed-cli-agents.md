---
type: Research
title: "Observed CLI agents as child Run peers"
description: "Grades the 17 child-Run contract clauses for Claude Code, Codex CLI, and Antigravity CLI when a host observes them through hooks or a PTY, or drives them headless over a JSON stream."
tags:
  - peer-agents
  - subagents
  - hooks
  - tmux
  - headless
status: draft
generated:
  by: "claude-code/claude-opus-5-5"
  at: "2026-12-19"
observed:
  date: "2026-12-19"
sources:
  - id: shipyard-sessions
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/docs/concepts/sessions-and-agents.mdx"
    title: "Shipyard agent state, turns, fidelity, and hook spool"
  - id: shipyard-integrations
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/docs/guides/agent-integrations.mdx#L28-L106"
    title: "Shipyard hooks per CLI, account folders, and hook guarantees"
  - id: shipyard-claude-adapter
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/integrations/adapters/claude.go#L6-L78"
    title: "Claude hook to agent state translation"
  - id: shipyard-codex-adapter
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/integrations/adapters/codex.go#L3-L37"
    title: "Codex hook and notify translation"
  - id: shipyard-screen
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/integrations/adapters/screen.go#L8-L34"
    title: "Screen fallback for CLIs without hooks"
  - id: shipyard-send
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/box/orchestrate.go#L26-L68"
    title: "tmux load-buffer, paste-buffer, and delayed Enter"
  - id: shipyard-expiry
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/box/turns.go#L1459-L1485"
    title: "Pending turns expire as lost after two minutes"
  - id: shipyard-derive
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/app/src/lib/derive.ts#L18-L30"
    title: "Session state fallback when no hook reported"
  - id: shipyard-transcript
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/transcript/claude.go#L63-L385"
    title: "Transcript reader skips sidechain lines and shows Agent calls as crew"
  - id: shipyard-locate
    resource: "https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/transcript/locate.go#L30-L70"
    title: "Where Shipyard finds Claude and Codex transcript files"
  - id: cc-hooks
    resource: "https://code.claude.com/docs/en/hooks.md"
    title: "Claude Code hooks reference, read against Claude Code 2.1.346"
  - id: cc-cli
    resource: "https://code.claude.com/docs/en/cli-reference.md"
    title: "Claude Code CLI flags, read against Claude Code 2.1.346"
  - id: cc-headless
    resource: "https://code.claude.com/docs/en/headless.md"
    title: "Claude Code programmatic runs, SIGTERM, structured output"
  - id: cc-sessions
    resource: "https://code.claude.com/docs/en/sessions.md#where-transcripts-are-stored"
    title: "Claude Code transcript location"
  - id: sdk-control
    resource: "https://github.com/anthropics/claude-agent-sdk-python/blob/6a1d71ee3c28fb5d01bd4a8fe5e6fdcf41ba4981/src/claude_agent_sdk/_internal/query.py#L631-L920"
    title: "Control requests on the stream-json wire: can_use_tool, interrupt, set_model"
  - id: sdk-result
    resource: "https://github.com/anthropics/claude-agent-sdk-python/blob/6a1d71ee3c28fb5d01bd4a8fe5e6fdcf41ba4981/src/claude_agent_sdk/types.py#L1766-L1782"
    title: "ResultMessage with cost, usage, structured output, deferred tool use"
  - id: codex-exec-events
    resource: "https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/exec/src/exec_events.rs#L12-L265"
    title: "codex exec --json thread, turn, and item events"
  - id: codex-exec-cli
    resource: "https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/exec/src/cli.rs#L63-L247"
    title: "codex exec flags, resume, output schema, ephemeral"
  - id: codex-permission-hook
    resource: "https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/hooks/src/events/permission_request.rs#L1-L60"
    title: "Codex PermissionRequest hook fold: deny wins"
  - id: codex-rollout
    resource: "https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/rollout/src/recorder.rs#L81-L101"
    title: "Codex rollout JSONL file naming"
  - id: codex-hooks-doc
    resource: "https://learn.chatgpt.com/docs/hooks"
    title: "Codex hooks documentation, read against codex-cli 0.177.3"
  - id: agy-headless
    resource: "https://antigravity.google/docs/cli/headless/"
    title: "Antigravity CLI headless mode and stream-json events"
  - id: agy-hooks
    resource: "https://antigravity.google/docs/hooks.md"
    title: "Antigravity hooks reference"
---

# Observed CLI agents as child Run peers

## Summary

A peer agent of this class owns its own session, transcript file, and model loop on a Machine, and the host only reacts to it.
The host reaches it two ways: an interactive CLI in tmux observed through lifecycle hooks and the screen, or a headless process driven over a JSON stream.
The headless sub-column satisfies most of the child contract natively for Claude Code, and partly for Codex and Antigravity.
The interactive sub-column depends on hook coverage, which differs per vendor and never carries token usage.
Stead can be the only durable transcript only in the headless sub-column, and only by turning off peer persistence, which also removes resume and revive.
Shipyard proves the interactive sub-column works as an observation and nudging plane, and it treats every guarantee beyond that as best effort.

## Mechanism

**Interactive, observed.** The host starts the vendor CLI in a tmux session in the Workspace directory, with the first prompt as an argument[^shipyard-sessions].
The CLI owns its session id and writes its transcript to `~/.claude/projects/<project>/<session-id>.jsonl`[^cc-sessions] or `$CODEX_HOME/sessions/*/*/*/rollout-*-<id>.jsonl`[^shipyard-locate][^codex-rollout].
Hooks configured in the CLI's own settings run a host command per lifecycle event and pass the session id, `cwd`, and `transcript_path` on stdin[^cc-hooks].
The host sends input by writing to the PTY: Shipyard loads the text into a tmux buffer, pastes it, waits 150 ms, then sends Enter[^shipyard-send].
That write has no acknowledgement. Shipyard marks a sent prompt `lost` with status `never started` when no hook reports a start within two minutes[^shipyard-expiry].

**Headless, streamed.** The host starts one process per turn or per session with stdio pipes.
`claude -p --input-format stream-json --output-format stream-json` keeps a session open and accepts further user messages and control requests on stdin[^cc-cli][^sdk-control].
`codex exec --json` prints `thread.started`, `turn.*`, and `item.*` events, and the process ends with the turn[^codex-exec-events].
`agy -p --output-format stream-json` prints `init`, `step_update`, and `result`, and `--input-format stream-json` keeps one process across turns[^agy-headless].
The peer still owns the session id in every case: `session_id`, `thread_id`, or `conversation_id`. Claude accepts a host-chosen UUID through `--session-id`[^cc-cli]. `codex exec --help` lists no such flag.

**Hook coverage per vendor.** Claude Code has 35 events and five hook types (`command`, `http`, `mcp_tool`, `prompt`, `agent`)[^cc-hooks].
Codex has 14 events including `SubagentStart` and `SubagentStop`, and it skips a non-managed hook until the user trusts it[^codex-hooks-doc].
Antigravity CLI has six events (`SessionStart`, `PreToolUse`, `PostToolUse`, `PreInvocation`, `PostInvocation`, `Stop`) and only the `command` type[^agy-hooks].
Hooks can steer the loop more than "observe" suggests. A Claude `Stop` block continues the turn with the hook's `reason`, and `SessionStart` can supply `initialUserMessage` in `-p` mode[^cc-hooks].
A Codex `Stop` block becomes a new user-style prompt[^codex-hooks-doc]. Antigravity `injectSteps` can add a `userMessage` at `SessionStart`, `PreInvocation`, or `PostInvocation`[^agy-hooks].
No vendor lets a hook select a model. Claude's `PreModelSwitch` can only block a switch, and Codex model-request hooks are diagnostic only[^cc-hooks][^codex-hooks-doc].

## Contract clauses

Column (a) is the interactive CLI observed by hooks or PTY. Column (b) is the headless CLI over a JSON stream. Mechanisms name the vendor when coverage differs.

| Id  | Clause               | Grade (a)                                       | Grade (b)                                       | Mechanism                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Source                                                                                                    |
| --- | -------------------- | ----------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| C1  | Spawn                | native                                          | native                                          | Both pass the brief as an argument and the Workspace as the working directory. Claude takes `--model` and `--effort`. Codex takes `-m` and `-c model_reasoning_effort`. `agy -p` takes `--model` and `--effort`.                                                                                                                                                                                                                                                                                                                                                                                                                      | [^cc-cli][^codex-exec-cli][^agy-headless][^shipyard-sessions]                                             |
| C2  | Event stream         | emulated                                        | native                                          | (a) Hooks carry lifecycle and tool names without assistant text. Text comes from tailing the peer's JSONL, which lags the live turn. (b) Claude emits typed messages with `parent_tool_use_id`. Codex emits agent message, reasoning, command, file change, and MCP items. Antigravity emits `step_update` with `tool_info`.                                                                                                                                                                                                                                                                                                          | [^cc-hooks][^cc-cli][^shipyard-transcript][^codex-exec-events][^agy-headless]                             |
| C3  | Delivery             | emulated                                        | emulated                                        | (a) A PTY paste plus Enter, with no receipt. Shipyard holds a queued prompt until the idle hook fires and refuses to type into a waiting agent. (b) Claude and Antigravity accept later user messages on stdin. Claude queues a message sent mid-turn. Interrupt is SIGINT or the `interrupt` control request. Codex exec takes one prompt per process. Step-boundary steer was not found.                                                                                                                                                                                                                                            | [^shipyard-send][^shipyard-sessions][^cc-cli][^cc-headless][^sdk-control][^agy-headless]                  |
| C4  | Resume               | native                                          | native                                          | (a) The tmux session outlives the host, and `claude --resume` or `codex resume` restarts a dead peer. (b) `claude -p --resume`, `codex exec resume <id>`, and `agy --conversation <id>`. State lives in the peer's files on the Machine.                                                                                                                                                                                                                                                                                                                                                                                              | [^shipyard-sessions][^cc-cli][^codex-exec-cli][^agy-headless]                                             |
| C5  | Stop                 | emulated                                        | native (Claude), not found (Codex, Antigravity) | (a) Shipyard stops the session's systemd scope: SIGTERM, then SIGKILL after 10 s. `SessionEnd` or pane exit is the settlement. (b) Claude: SIGINT ends the turn, and SIGTERM exits 143 with no result for that turn. Codex and Antigravity signal behavior was not found.                                                                                                                                                                                                                                                                                                                                                             | [^shipyard-sessions][^cc-headless]                                                                        |
| C6  | Approvals            | emulated                                        | native (Claude), emulated (Codex, Antigravity)  | (a) `PreToolUse` and `PermissionRequest` hooks return allow or deny. A Claude hook that crashes or times out lets the call proceed unless it sets `onFailure: "block"`. Codex folds hook decisions so any deny wins. It rejects `ask` on `PreToolUse`, and an unsupported `PreToolUse` output fails the hook while the tool still runs. (b) Claude: `--permission-prompt-tool`, the `can_use_tool` control request, and `--permission-prompts none` to deny. A Manual-mode `claude -p` call that nobody approves is denied. `--tools` and `--disallowedTools` restrict the set. Codex and Antigravity rely on hooks and policy rules. | [^cc-hooks][^codex-hooks-doc][^codex-permission-hook][^cc-cli][^cc-headless][^sdk-control][^agy-headless] |
| C7  | Validated result     | emulated                                        | native                                          | (a) A `Stop` hook checks `last_assistant_message` and blocks with a reason until it validates. Claude caps this at eight consecutive continuations. (b) Claude `--json-schema` returns `structured_output` and omits it when invalid. Codex `--output-schema` and `agy --json-schema` shape the final reply. Their validation side was not read.                                                                                                                                                                                                                                                                                      | [^cc-hooks][^cc-headless][^codex-exec-cli][^agy-headless]                                                 |
| C8  | Needs input          | emulated                                        | native (Claude), not found (Codex, Antigravity) | (a) The question is on screen, and Claude reports it as `PermissionRequest` or `Notification` with `elicitation_dialog`. The answer is a typed key. It survives a host restart only while the peer process lives. (b) Claude: `PreToolUse` returns `defer`, the result carries `deferred_tool_use`, and `--resume` answers through `updatedInput`. Codex and Antigravity: not found.                                                                                                                                                                                                                                                  | [^shipyard-claude-adapter][^cc-hooks][^sdk-result]                                                        |
| C9  | Revive               | native                                          | native                                          | (a) An idle pane accepts a new paste. An exited one fails with `session_exited` and needs a resume. (b) Each vendor resumes by id with a new prompt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | [^shipyard-sessions][^cc-cli][^codex-exec-cli][^agy-headless]                                             |
| C10 | Usage and cost       | not found                                       | native                                          | (a) No hook payload carries tokens. Shipyard's transcript readers parse none, and no transcript usage format was read. (b) Claude `result` has `usage`, `model_usage`, and `total_cost_usd`, which is a client estimate. Codex `turn.completed` has token counts and no cost. Antigravity `result` has token counts. How subscription billing appears in either column was not found.                                                                                                                                                                                                                                                 | [^cc-hooks][^cc-cli][^sdk-result][^codex-exec-events][^agy-headless]                                      |
| C11 | Model selection      | emulated                                        | emulated                                        | Both pick model and effort at each process start or resume. (a) A mid-session switch through the PTY was not traced. (b) Claude's stream carries `set_model`, read in the SDK. Codex exec and Antigravity mid-session switch: not found.                                                                                                                                                                                                                                                                                                                                                                                              | [^cc-cli][^sdk-control][^codex-exec-cli]                                                                  |
| C12 | Fork                 | native (Claude, Codex), not found (Antigravity) | native (Claude, Codex), not found (Antigravity) | Claude `--resume <id> --fork-session` and `codex exec fork`. Both fork only the peer's own stored history. Forking from host-supplied history was not found. Antigravity fork was not found.                                                                                                                                                                                                                                                                                                                                                                                                                                          | [^cc-cli][^codex-exec-cli]                                                                                |
| C13 | Transcript authority | impossible                                      | emulated                                        | The peer writes its own JSONL and resumes only from it. (a) No interactive opt-out was read. (b) Claude `--no-session-persistence` and Codex `--ephemeral` stop the write, which also removes C4 and C9.                                                                                                                                                                                                                                                                                                                                                                                                                              | [^cc-sessions][^cc-cli][^codex-exec-cli][^codex-rollout]                                                  |
| C14 | Nested subagents     | emulated                                        | native                                          | (a) Claude and Codex fire `SubagentStart` and `SubagentStop` with `agent_id`, but `SubagentStart` cannot block creation. Antigravity reports only `rootConversationId`. Removing the `Agent` tool through `--disallowedTools` disables them in Claude. (b) Claude tags child messages with `parent_tool_use_id` and streams foreground subagent text only with `--forward-subagent-text`. Codex emits `collab_tool_call` items with receiver thread ids. Antigravity emits `subagent_info`.                                                                                                                                           | [^cc-hooks][^codex-hooks-doc][^agy-hooks][^cc-cli][^codex-exec-events][^agy-headless]                     |
| C15 | Placement            | native                                          | native                                          | The peer process runs on the Machine that holds the files. The transport is a local PTY or stdio pipe, so the host needs a daemon on that Machine.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | [^shipyard-sessions]                                                                                      |
| C16 | Host tools           | native                                          | native (Claude), not found (Codex, Antigravity) | (a) The host writes an MCP server into the CLI's config, as Shipyard does with `berthd mcp`. (b) Claude `--mcp-config` with `--strict-mcp-config`, and in-process servers over `mcp_message`. Codex and Antigravity CLI MCP configuration was not read.                                                                                                                                                                                                                                                                                                                                                                               | [^shipyard-integrations][^cc-cli][^sdk-control]                                                           |
| C17 | Provider auth        | native                                          | native                                          | Each CLI keeps its login in a config directory that `CLAUDE_CONFIG_DIR` or `CODEX_HOME` selects. A multi-owner host needs one directory and one OS user per owner, since hooks and transcripts are readable by that user.                                                                                                                                                                                                                                                                                                                                                                                                             | [^shipyard-integrations]                                                                                  |

Hook-dependent clauses: C2, C3, C5, C6, C7, C8, and C14 in column (a). In column (b), C6 depends on hooks for Codex and Antigravity, and C8 depends on a Claude `PreToolUse` hook returning `defer`.
Codex needs a one-time trust per hook definition, or `--dangerously-bypass-hook-trust`, before any of them fire[^codex-hooks-doc][^codex-exec-cli].
Antigravity has no `PermissionRequest`, `Notification`, or subagent events, so C8 and C14 in column (a) fall back to the screen[^agy-hooks].
Shipyard's adapter roster has no Antigravity entry at the pinned revision, so `agy` there runs at `screen` fidelity[^shipyard-sessions].

## Reference harnesses

**[Shipyard](../../harnesses/shipyard.md)** is the closest instance of column (a).

- **State from hooks.** `berth hook TOOL EVENT` maps each hook to `agent.ready`, `agent.started`, `agent.waiting`, `agent.finished`, or `agent.exited`[^shipyard-integrations].
  For Claude, `PostToolUse` means working again, because no hook fires when a permission is granted[^shipyard-claude-adapter].
  Only `permission_prompt`, `elicitation_dialog`, and `agent_needs_input` notifications mean "needs you". `idle_prompt` and `auth_success` are ignored[^shipyard-claude-adapter].
  Codex maps the same way, and older Codex reports only `finished` through `notify`[^shipyard-codex-adapter].
- **Identity.** Every session gets `BERTH_SESSION` in its environment, and the hook sends it back. The peer's `session_id` is stored beside it as `agent_session_id`[^shipyard-integrations][^shipyard-claude-adapter].
- **Turns.** The box keeps a ledger of turns, numbered by event order. A prompt sent mid-turn gets its own turn that starts when the agent takes it up[^shipyard-sessions].
- **When a hook never fires.** While `berthd` is down, `berthd hook` spools events in `~/.berth/box/spool/` and publishes them in order on restart[^shipyard-sessions].
  A pending turn with no start after two minutes ends `lost`, status `never started`[^shipyard-expiry]. An open turn that nothing settles across a restart also ends `lost`[^shipyard-sessions].
  A CLI without hooks drops to `screen` fidelity: the pane is read every two seconds, an approval regex means waiting, and a quiet screen ends the turn[^shipyard-sessions][^shipyard-screen].
  The app shows `running` for an agent with no report at all[^shipyard-derive]. A hook never fails or blocks the agent[^shipyard-integrations].
- **Approvals.** Shipyard observes `PermissionRequest` and never answers it. The owner answers by keystroke, and `--force` is required to type into a waiting agent[^shipyard-sessions].
- **Peer subagents.** The hook adapters ignore `SubagentStart` and `SubagentStop`[^shipyard-claude-adapter].
  The transcript reader skips sidechain lines and draws each `Agent` or `Task` call as a crew member until its task notification arrives[^shipyard-transcript]. It cannot bound or stop them.
- **Usage.** Shipyard reports cgroup resource use per session, not tokens[^shipyard-sessions]. Hooks forward identifiers and `cwd` only, never prompts or transcripts[^shipyard-integrations].

**[Orca](../../harnesses/orca.md)** uses a 22-target hook roster as PTY evidence and maps each CLI to its own resume argv.
It records transcript paths from hook metadata where the id does not name the file. Its structured Claude and Codex path is the SDK and app-server class, not this one.

**[Tortie](../../harnesses/tortie.md)** keeps CLIs in a private tmux server and writes a SQLite manifest before spawn.
After a reboot it restores scrollback and pre-types `claude --resume <uuid>`, but the owner fires it.

**[Superset](../../harnesses/superset.md)** declares each terminal agent as `command`, `promptCommand`, `resumeCommand`, `forkCommand`, and `nonInteractiveCommand`. That list matches the per-vendor argv a host must hold for both columns.

**[Ghostex](../../harnesses/ghostex.md)** runs session daemons that outlive its server. A wire-generation change kills every live agent, so peer process lifetime is a host cost.

**[MonoCode](../../harnesses/monocode.md)** wraps installed CLIs with typed harness events and states that it owns the saved transcript. Provider context may be ephemeral.

**[ECC](../../harnesses/ecc.md)** supervises CLI processes from a SQLite output log and installs observer hooks that append to a JSONL file.

**[Happy](../../harnesses/happy.md)** wraps `claude` and `codex` for phone control. Enabling its sandbox forces Claude's permission mode to bypass.

**[Clawboo](../../harnesses/clawboo.md)** starts peer coding CLIs with their own approvals off.

**[Tucano](../../harnesses/tucano.md)** starts peer CLIs without built-in tools and serves tools through a per-turn MCP gateway. That moves C6 and C16 to the host, but only while the CLI has no shell of its own.

**[Touri](../../harnesses/touri.md)** lets each member keep its own provider session and caps delegation at depth 2. **[Codync](../../harnesses/codync.md)** runs installed CLIs on each computer, and the host owns the transcript sequence.

[OpenBot](../../harnesses/openbot.md) drives Codex through app-server threads, so it belongs to another row. [Solo](../../harnesses/solo.md), [Conductor](../../harnesses/conductor.md), and [AionUi](../../harnesses/aionui.md) were not read for this row.

## Smallest adapter

A bounded child Run needs column (b) only. Column (a) adds the owner's terminal view and nothing the contract requires.

1. The Machine daemon starts `claude -p --input-format stream-json --output-format stream-json --verbose` in the Workspace.
   It passes `--session-id <uuid>`, `--model`, `--effort`, `--json-schema`, `--tools`, `--disallowedTools Agent`, and `--strict-mcp-config --mcp-config` with Stead's MCP server[^cc-cli].
2. Permissions go to `--permission-prompt-tool` on that MCP server, or `--permission-prompts none` for a `read-only` or unattended Run. Stead's permission groups decide each call[^cc-cli][^cc-headless].
3. The daemon appends every stdout line to the Run's event stream before acting on it. The `result` line settles the Run and supplies `structured_output` and usage[^sdk-result].
4. A Stop sends SIGINT, then SIGTERM after a deadline[^cc-headless].
5. Stead stores the peer session id on the Run and treats the Machine's JSONL as resume state, not as the transcript of record.

Codex needs `codex exec --json --output-schema` per turn, `codex exec resume` for revive, and a trusted `PermissionRequest` hook for approvals[^codex-exec-cli][^codex-hooks-doc].
Antigravity needs `agy -p --output-format stream-json --json-schema` with policy rules, because headless approval soft-denies[^agy-headless].

## Unverified

- Claude, Codex, and Antigravity vendor pages are unversioned. Cells citing them are vendor claims, read against the installed `claude` 2.1.346 and `codex-cli` 0.177.3. `agy` is not installed here.
- Whether a Claude user message sent on stdin mid-turn lands at the next step boundary or after the turn.
- Codex exec behavior on SIGINT or SIGTERM, its default approval behavior without hooks, and whether `--output-schema` is validated client-side.
- Whether `--dangerously-bypass-hook-trust` implies that every Codex hook event fires under `codex exec`.
- Antigravity resume storage location, fork, signal handling, and MCP configuration for the CLI.
- Token usage inside the Claude and Codex transcript files. No format was read.
- Shipyard was read from source at the pinned revision. No CLI, hook, or Shipyard binary was run.

[^shipyard-sessions]: [Shipyard agent state, turns, fidelity, and hook spool](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/docs/concepts/sessions-and-agents.mdx#L119-L213)

[^shipyard-integrations]: [Shipyard hooks per CLI, account folders, and hook guarantees](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/docs/guides/agent-integrations.mdx#L28-L106)

[^shipyard-claude-adapter]: [Claude hook to agent state translation](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/integrations/adapters/claude.go#L6-L78)

[^shipyard-codex-adapter]: [Codex hook and notify translation](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/integrations/adapters/codex.go#L3-L37)

[^shipyard-screen]: [Screen fallback for CLIs without hooks](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/integrations/adapters/screen.go#L8-L34)

[^shipyard-send]: [tmux load-buffer, paste-buffer, and delayed Enter](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/box/orchestrate.go#L26-L68)

[^shipyard-expiry]: [Pending turns expire as lost after two minutes](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/box/turns.go#L1459-L1485)

[^shipyard-derive]: [Session state fallback when no hook reported](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/app/src/lib/derive.ts#L18-L30)

[^shipyard-transcript]: [Transcript reader skips sidechain lines and shows Agent calls as crew](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/transcript/claude.go#L63-L67)

[^shipyard-locate]: [Where Shipyard finds Claude and Codex transcript files](https://github.com/cosscom/shipyard/blob/b140a0ffe8cd44ba4d410f3f100d1cc34acb6790/internal/transcript/locate.go#L30-L70)

[^cc-hooks]: [Claude Code hooks reference, read against Claude Code 2.1.346](https://code.claude.com/docs/en/hooks.md)

[^cc-cli]: [Claude Code CLI flags, read against Claude Code 2.1.346](https://code.claude.com/docs/en/cli-reference.md)

[^cc-headless]: [Claude Code programmatic runs, SIGTERM, structured output](https://code.claude.com/docs/en/headless.md)

[^cc-sessions]: [Claude Code transcript location](https://code.claude.com/docs/en/sessions.md#where-transcripts-are-stored)

[^sdk-control]: [Control requests on the stream-json wire: can_use_tool, interrupt, set_model](https://github.com/anthropics/claude-agent-sdk-python/blob/6a1d71ee3c28fb5d01bd4a8fe5e6fdcf41ba4981/src/claude_agent_sdk/_internal/query.py#L631-L920)

[^sdk-result]: [ResultMessage with cost, usage, structured output, deferred tool use](https://github.com/anthropics/claude-agent-sdk-python/blob/6a1d71ee3c28fb5d01bd4a8fe5e6fdcf41ba4981/src/claude_agent_sdk/types.py#L1766-L1782)

[^codex-exec-events]: [codex exec --json thread, turn, and item events](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/exec/src/exec_events.rs#L12-L265)

[^codex-exec-cli]: [codex exec flags, resume, output schema, ephemeral](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/exec/src/cli.rs#L63-L247)

[^codex-permission-hook]: [Codex PermissionRequest hook fold: deny wins](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/hooks/src/events/permission_request.rs#L1-L60)

[^codex-rollout]: [Codex rollout JSONL file naming](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/rollout/src/recorder.rs#L81-L101)

[^codex-hooks-doc]: [Codex hooks documentation, read against codex-cli 0.177.3](https://learn.chatgpt.com/docs/hooks)

[^agy-headless]: [Antigravity CLI headless mode and stream-json events](https://antigravity.google/docs/cli/headless/)

[^agy-hooks]: [Antigravity hooks reference](https://antigravity.google/docs/hooks.md)

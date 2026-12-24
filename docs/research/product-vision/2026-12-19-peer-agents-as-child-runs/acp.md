---
type: Research
title: "Peer agents over ACP as child Runs"
description: "Grades the 17 child-Run contract clauses for a peer agent that Stead drives as an Agent Client Protocol client over a stdio child process."
tags: [acp, peer-agent, subagents, child-runs, protocol]
status: draft
observed:
  date: "2026-12-19"
  revision: "0514d64fa228df0b9def0446829d49046fc2e0f4"
generated:
  by: "claude-code/claude-opus-5-5"
  at: "2026-12-19"
sources:
  - id: acp-meta
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/meta.json"
    title: "ACP v1 stable method table"
  - id: acp-meta-unstable
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/meta.unstable.json"
    title: "ACP v1 unstable method table"
  - id: acp-v2-meta
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v2/meta.json"
    title: "ACP v2 beta method table"
  - id: acp-v2-changelog
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v2/CHANGELOG.md"
    title: "ACP v2 schema changelog (2.0.0-beta.8)"
  - id: acp-schema
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/schema.json"
    title: "ACP v1 stable JSON schema (schema-v1.39.0)"
  - id: acp-schema-unstable
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/schema.unstable.json"
    title: "ACP v1 unstable JSON schema"
  - id: acp-session-setup
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-setup.mdx"
    title: "ACP v1 session setup"
  - id: acp-prompt-turn
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/prompt-turn.mdx"
    title: "ACP v1 prompt turn"
  - id: acp-tool-calls
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/tool-calls.mdx"
    title: "ACP v1 tool calls and permission requests"
  - id: acp-subagents
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/subagents.mdx"
    title: "ACP v1 subagents"
  - id: acp-elicitation
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/elicitation.mdx"
    title: "ACP v1 elicitation"
  - id: acp-config-options
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-config-options.mdx"
    title: "ACP v1 session config options"
  - id: acp-transports
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/transports.mdx"
    title: "ACP v1 transports"
  - id: acp-auth
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/authentication.mdx"
    title: "ACP v1 authentication"
  - id: acp-fork
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/draft/session-fork.mdx"
    title: "ACP v1 draft session fork"
  - id: acp-v2-lifecycle
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v2/draft/prompt-lifecycle.mdx"
    title: "ACP v2 draft prompt lifecycle"
  - id: acp-quotas
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/rfds/quotas-and-limits.mdx"
    title: "ACP RFD: quotas and limits"
  - id: acp-agents
    resource: "https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/get-started/agents.mdx"
    title: "ACP agents list"
  - id: claude-agent-acp
    resource: "https://github.com/agentclientprotocol/claude-agent-acp/tree/37be4f3713172c663ab048485f34e683e117bdc7"
    title: "claude-agent-acp adapter source (release v0.118.1 line)"
  - id: codex-acp
    resource: "https://github.com/agentclientprotocol/codex-acp/tree/39db6945183e308712631e1f2ecec94f2ce4139c"
    title: "codex-acp adapter source (release v2.16.1 line)"
---

# Peer agents over ACP as child Runs

## Summary

ACP gives Stead a stdio JSON-RPC wire to a peer agent, with stable methods for session start, prompt, cancel, resume, permission requests, questions, model options, child-session visibility and cost.
The peer agent mints the session id and keeps the resumable history, so Stead cannot be the only durable store of a child Run's transcript.
Stable ACP has no mid-turn steer, no output schema, no per-request token usage, and no way to force every tool call through the host.
Both widely used adapters, `claude-agent-acp` and `codex-acp`, add a `_session/steering` extension. `claude-agent-acp` also takes Claude Agent SDK options through `_meta`.
A pending permission request or question dies with the peer process and its pipes, so losing the process that holds the pipes loses the in-flight turn.
The peer must run on the Machine that holds the files, because stable ACP defines only the stdio transport.

## Mechanism

The canonical repository is `agentclientprotocol/agent-client-protocol`.
At the pinned revision the stable wire is protocol version `1`, published as `schema-v1.39.0`[^acp-schema].
Methods split into three tiers.
Stable v1 methods appear in `meta.json`[^acp-meta].
Unstable v1 methods appear only in `meta.unstable.json`, such as `session/fork`, `quota/status` and `mcp/message`[^acp-meta-unstable].
The `token_usage` update exists only in the unstable schema[^acp-schema-unstable].
A breaking v2 is at `2.0.0-beta.8`[^acp-v2-changelog], and its method table drops `session/load`, `session/set_mode`, `fs/*` and `terminal/*`[^acp-v2-meta].

**Transport.** Stable v1 defines one transport.
The client launches the agent as a subprocess and exchanges newline-delimited JSON-RPC on stdin and stdout[^acp-transports].
Streamable HTTP is an RFD, not a stable transport.

**Session lifecycle.** Stead plays the client role.

1. `initialize` negotiates the protocol version and capabilities in both directions.
2. `authenticate` runs one of the agent's advertised `authMethods` of type `agent`. For a `terminal` method, the client runs the agent program interactively and must not pass that method to `authenticate`. After a successful terminal login, the client reconnects and initializes the agent again before `session/new`[^acp-auth].
3. `session/new` takes an absolute `cwd`, `mcpServers`, and optional `additionalDirectories`, `systemPrompt` and `configOptions`[^acp-schema]. The agent returns the `sessionId`.
4. `session/prompt` starts a turn. The agent streams `session/update` notifications and calls client methods. The response carries only a `stopReason`: `end_turn`, `max_tokens`, `max_turn_requests`, `refusal` or `cancelled`[^acp-prompt-turn].
5. `session/cancel` is a notification. The agent aborts work and answers the open prompt with `cancelled`.
6. `session/load` replays history, and `session/resume` reconnects without replay. Each needs its own advertised capability[^acp-session-setup].
7. `session/list`, `session/close` and `session/delete` are stable and capability-gated[^acp-meta].

Only `session/new`, `session/prompt`, `session/cancel` and `session/update` are baseline. Every other method works only where the agent advertises it.

**Session updates.** The stable `SessionUpdate` union has `user_message_chunk`, `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`, `plan_update`, `plan_removed`, `available_commands_update`, `current_mode_update`, `config_option_update`, `session_info_update`, `usage_update`, `notice`, `compaction_update`, `compaction_summary_chunk`, `subagent_update`, `session_message` and `session_message_chunk`[^acp-schema].

**Client methods.** The agent can call `session/request_permission`, `elicitation/create`, `fs/read_text_file`, `fs/write_text_file` and five `terminal/*` methods[^acp-meta].
The `fs` and `terminal` methods exist only when the client advertises them.
They let the agent act inside the client's environment instead of its own.

**Identity.** The agent owns the session.
It mints `sessionId`, decides which history to keep, and replays it on `session/load`.
Stead would store `sessionId` as adapter correlation on the child Run, never as a second session system.

## Contract clauses

Grading rule: the Grade column gives the weakest part of the clause.
The Mechanism cell grades each part of a compound clause.
"Stable", "unstable" and "v2 beta" name the ACP tier.
"Extension" names an adapter-specific `_`-prefixed method or `_meta` key outside the spec.

| Id  | Clause               | Grade      | Mechanism                                                                                                                                                                                                                                                             | Source                                              |
| --- | -------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| C1  | Spawn                | native     | Stable `session/new` takes `cwd` and `configOptions`. The brief goes in the first `session/prompt`. Model and effort use options with category `model` and `thought_level`, where the agent offers them.                                                              | [^acp-schema][^acp-config-options]                  |
| C2  | Event stream         | native     | Stable `session/update` carries message chunks, thought chunks, `tool_call` and `tool_call_update` with status and content. Each update has a type tag that Stead can store as a Run event.                                                                           | [^acp-prompt-turn][^acp-schema]                     |
| C3  | Delivery             | not found  | Interrupt is emulated with `session/cancel` then a new prompt. Steer is not found in the spec, stable or unstable. Both adapters add a `_session/steering` extension. Queue is emulated by Stead holding the message.                                                 | [^acp-schema][^claude-agent-acp][^codex-acp]        |
| C4  | Resume               | native     | Stable `session/resume` and `session/load`, where advertised. State lives in the peer agent's store on its host. An in-flight turn does not survive a peer process exit.                                                                                              | [^acp-session-setup]                                |
| C5  | Stop                 | native     | Stable `session/cancel` settles the prompt with `stopReason: "cancelled"`. Forced stop is a process kill of the stdio child. Stable `session/close` frees the session where advertised.                                                                               | [^acp-prompt-turn][^acp-transports]                 |
| C6  | Approvals            | not found  | Per-call decisions are native through stable `session/request_permission`, but the agent MAY skip asking. Restricting the tool set is not found in the spec. Fail-closed holds only for calls the agent asks about.                                                   | [^acp-tool-calls][^claude-agent-acp]                |
| C7  | Validated result     | emulated   | No output schema exists in the stable or unstable schema. Stead can pass an MCP server whose `yield` tool carries an `inputSchema` and validate the call.                                                                                                             | [^acp-schema][^acp-schema-unstable]                 |
| C8  | Needs input          | emulated   | Asking is native through stable `elicitation/create` with a JSON Schema form. That request dies with the process. Across a restart, Stead emulates it with an MCP `needs_input` tool, a resumed session and a new prompt.                                             | [^acp-elicitation][^acp-subagents]                  |
| C9  | Revive               | native     | An idle session takes another stable `session/prompt`. After a process exit, Stead calls `session/resume` or `session/load` first.                                                                                                                                    | [^acp-session-setup]                                |
| C10 | Usage and cost       | emulated   | Stable `usage_update` reports context `used`, `size` and an optional cumulative `cost`. Per-turn cost is a delta Stead computes. Per-request tokens are unstable `token_usage`. Subscription windows are unstable `quota/status`.                                     | [^acp-prompt-turn][^acp-meta-unstable][^acp-quotas] |
| C11 | Model selection      | native     | Stable `session/set_config_option` changes `model` or `thought_level` options. The spec allows a change while the agent generates. The options exist only where the agent publishes them.                                                                             | [^acp-config-options]                               |
| C12 | Fork                 | emulated   | Unstable `session/fork` copies an ACP session's history. A host-supplied history method is not found. Stead can emulate it lossily with the parent transcript in stable `systemPrompt` or the first prompt.                                                           | [^acp-meta-unstable][^acp-fork]                     |
| C13 | Transcript authority | impossible | The agent mints the session and keeps the history that `session/load` replays. The spec has no method to give the agent a host-held transcript. Stead can journal updates but cannot be the only resumable store.                                                     | [^acp-session-setup][^acp-meta]                     |
| C14 | Nested subagents     | not found  | Seeing children is native through stable `subagent_update`, if the client advertises `subagents`. Per-child cancel needs a per-child capability. Bounding or disabling them is not found in the spec.                                                                 | [^acp-subagents][^claude-agent-acp]                 |
| C15 | Placement            | native     | Stable stdio requires a local child process. The peer must run on the Machine that holds the files, or use client `fs/*` and `terminal/*`, which v2 beta drops.                                                                                                       | [^acp-transports][^acp-v2-meta]                     |
| C16 | Host tools           | native     | Stable `session/new` passes `mcpServers`. Agents must support stdio MCP, and HTTP and SSE are optional. A Stead tool server reaches the peer as a stdio bridge on the Machine or as HTTP where advertised. Client `fs/*` and `terminal/*` are stable v1.              | [^acp-session-setup][^acp-meta]                     |
| C17 | Provider auth        | native     | Stable `authenticate` runs an `agent` method. A `terminal` method has the client run the agent program interactively instead. Each adapter keeps peer state in its own home, `CLAUDE_CONFIG_DIR` or `CODEX_HOME`. A multi-user host must isolate that home per owner. | [^acp-auth][^claude-agent-acp][^codex-acp]          |

Notes on the compound cells follow.

**C3.** Stable v1 is silent on a `session/prompt` sent while a turn is open.
The v2 beta lifecycle says the agent MUST NOT reject a prompt only because work is active.
The agent decides whether insertion steers current work or starts new work[^acp-v2-lifecycle].
In `claude-agent-acp`, `src/v1/steering.ts` defines `_session/steering`, and `src/steering-priority.ts` takes the message at the next tool boundary[^claude-agent-acp].
In `codex-acp`, `src/AcpExtensions.ts` defines the same method with outcomes `injected`, `startedNewTurn`, `failed` and `promptRequired`[^codex-acp].
It maps to Codex App Server `turn/steer`.

**C6.** The client can only select one of the `options` the agent supplies, of kind `allow_once`, `allow_always`, `reject_once` or `reject_always`[^acp-schema].
The spec says the agent MAY request permission before a tool call[^acp-tool-calls].
An agent in a bypass mode never asks.
`claude-agent-acp` accepts `disallowedTools` and `tools` under `_meta.claudeCode.options` on `session/new` (`src/new-session-meta.ts`)[^claude-agent-acp].
That is the only tool restriction found, and it covers one peer.

**C8.** `claude-agent-acp` maps the `AskUserQuestion` tool onto `elicitation/create` (`src/elicitation.ts`)[^claude-agent-acp].
`codex-acp` maps Codex `request_user_input` the same way and can deliver a late answer through its steering queue (`src/CodexAsyncQuestions.ts`)[^codex-acp].
The subagents page says replay MUST NOT send a recorded request again[^acp-subagents].

**C10.** `claude-agent-acp` fills `cost` from the Claude Agent SDK `total_cost_usd`[^claude-agent-acp].
`codex-acp` sends `used` and `size` with no `cost` (`src/CodexEventHandler.ts`)[^codex-acp].
The quotas RFD lists Claude Code subscription windows and Codex metered buckets as the data an agent would report[^acp-quotas].

**C14.** A child session's updates and requests arrive on the child's own `sessionId`, and sessions nest to any depth[^acp-subagents].
Exposure is optional for the agent.
An agent can use subagents without exposing them and report only through the parent.
Withholding the client `subagents` capability hides children but does not stop them.
For Claude, disallowing the `Agent` or `Task` tool through `_meta` would disable them. No source confirms this end to end.

## Reference harnesses

| Note                                                    | Session identity                                                                | Resume                                                                                         | Approvals                                                                             | Nested subagents                                             | Usage                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------- |
| [Zeron](../../harnesses/zeron.md)                       | The engine owns the chat document. ACP is the common wire for Claude and Codex. | A durable command ledger with at-most-once entries.                                            | Sandbox policy became adapter-owned.                                                  | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [Orchestrator.inc](../../harnesses/orchestrator.md)     | Durable session facts in the daemon.                                            | Detached per-session ACP hosts survive a daemon replace. Hibernation waits for a settled turn. | A turn with a pending approval never hibernates.                                      | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [Silo](../../harnesses/silo.md)                         | A host journal paints restore.                                                  | `resume` wins over `load`. The in-flight turn does not survive quit.                           | It rejected a detached daemon because ACP agents block on client RPCs.                | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [Orca](../../harnesses/orca.md)                         | The execution host owns the child, and records an opaque provider-handle chain. | `new`, `load` or `resume`, with auth retry. Resume can become unprovable.                      | Malformed permission answers collapse to cancellation. Bypass is the default posture. | Not recorded in the note.                                    | Polls a provider usage endpoint for OpenCode Go.                       |
| [Paseo](../../harnesses/paseo.md)                       | A Paseo agent id, with `paseo.parent-agent-id`.                                 | `closed` keeps identity without a live process.                                                | Hub MCP preapproval must fail closed.                                                 | Provider children are imported while the provider owns them. | Not recorded in the note.                                              |
| [Paperclip](../../harnesses/paperclip.md)               | An adapter session codec.                                                       | Explicit CLI `--resume` argv on the legacy path.                                               | Ask-first approvals. An ACP failure fails the run with no CLI fallback.               | Not recorded in the note.                                    | Cost events with tokens and cents. Hard stops block on unpriced usage. |
| [bb](../../harnesses/bb.md)                             | Separate bb-thread and provider-thread mappings.                                | It rejects a resume when another bb thread hosts the provider thread.                          | Mode clamped by a machine ceiling that defaults to `full`.                            | Manager threads own child threads.                           | Not recorded in the note.                                              |
| [Jean](../../harnesses/jean.md)                         | `(serverId, resourceId)` identity.                                              | It refuses a fake resume.                                                                      | Grok and Kimi ACP approvals fail closed.                                              | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [Omnigent](../../harnesses/omnigent.md)                 | A declared `acp-subprocess` integration mode.                                   | A declared resume kind per harness.                                                            | ALLOW, DENY and ASK policies.                                                         | Child agents get tool allowlists.                            | Not recorded in the note.                                              |
| [CodexHost](../../harnesses/codex-host.md)              | Native wire first, ACP as fallback.                                             | Adapters own inspect, open and close.                                                          | Adapters map permission selects.                                                      | An optional subagent surface per adapter.                    | An optional usage surface per adapter.                                 |
| [Rowboat](../../harnesses/rowboat.md)                   | ACP sessions share the chat session store.                                      | Not recorded in the note.                                                                      | A model classifier approves by default.                                               | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [Kandev](../../harnesses/kandev.md)                     | A Go control plane owns state. `agentctl` owns the ACP child.                   | Profiles can block resume.                                                                     | Not recorded in the note.                                                             | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [qwen-audio-agent](../../harnesses/qwen-audio-agent.md) | The gateway encodes backend session keys in a registry.                         | Not recorded in the note.                                                                      | An owner-bound permission broker.                                                     | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [Qwen Code](../../harnesses/qwen-code.md)               | `qwen serve` shares one ACP session across clients.                             | Not recorded in the note.                                                                      | The first client to answer wins. The approval ladder includes YOLO.                   | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [OpenHands](../../harnesses/openhands.md)               | The Agent Server relays ACP turns from a stdio subprocess.                      | Not recorded in the note.                                                                      | Not recorded in the note.                                                             | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [Emdash](../../harnesses/emdash.md)                     | The host owns tasks and conversation lifecycle over an ACP session runtime.     | Not recorded in the note.                                                                      | Not recorded in the note.                                                             | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [goose](../../harnesses/goose.md)                       | goose is an ACP agent, not a host.                                              | Not recorded in the note.                                                                      | Typed `Allow`, `Deny` or `RequireApproval` inspections.                               | Not recorded in the note.                                    | Not recorded in the note.                                              |
| [Buzz](../../harnesses/buzz.md)                         | The README lists ACP agent execution.                                           | Not recorded in the note.                                                                      | Not recorded in the note.                                                             | Not recorded in the note.                                    | Not recorded in the note.                                              |

"Not recorded in the note" means a keyword search of that note found nothing for the column.
Other notes mention ACP as one provider path among several: [OpenBot](../../harnesses/openbot.md) stores the peer's external session id and resumes with the host Workspace as `cwd`.
[Waku](../../harnesses/waku.md) declares steer flags per adapter, [T3 Code](../../harnesses/t3-code.md) lists ACP providers, and [Delta](../../harnesses/delta.md) runs Claude Agent over ACP.
[Shipyard](../../harnesses/shipyard.md) uses no ACP.

Zeron records two workarounds directly relevant to this row.
A blanket quiet timer settled prompts still running and let a second prompt hit a busy agent, so Zeron retired it.
Steering semantics became adapter-defined after the move to ACP.
[CodexHost](../../harnesses/codex-host.md) and Paseo prefer a native wire where one exists and fall back to ACP.

**Adopters.** The ACP agents page is a vendor list, not source evidence[^acp-agents].
It lists native commands for Gemini CLI, GitHub Copilot CLI, OpenCode, OpenHands, Kimi CLI, Junie, Augment Code, Cursor, Cline, goose and Qwen Code.
It lists adapters for the Claude Agent SDK (`claude-agent-acp`) and Codex CLI (`codex-acp`).
The page links `zed-industries/claude-agent-acp`, which resolves to `agentclientprotocol/claude-agent-acp`.
Only the two adapters were read in source here. Antigravity does not appear on the page.

## Smallest adapter

The minimum for one bounded child task, with Stead as the ACP client.

1. **Launch.** The Machine daemon spawns the peer agent command as a stdio child in the child Run's Workspace root and holds its pipes. Stead never runs it on the API host. A worker crash then leaves the turn running, and a Machine daemon restart loses it.
2. **Initialize.** Send `initialize` with `fs` and `terminal` off, so the peer agent uses its own tools on that Machine. Fail the Run if the agent needs a `terminal` auth method.
3. **Isolate auth.** Point the peer agent's home (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) at a per-owner directory. Never share one home across owners.
4. **Open.** Call `session/new` with the Workspace `cwd` and one Stead MCP server that exposes `yield` and `needs_input`. Use a loopback, token-bound bridge on the Machine, as [bb](../../harnesses/bb.md) does. Store the returned `sessionId` on the child Run.
5. **Configure.** Set `model` and `thought_level` options from the spawn tool call. Fail the spawn if the requested value is not offered.
6. **Prompt.** Send the brief as one `session/prompt`. Append each `session/update` to the Run event stream and project it into `messages.parts`.
7. **Approve.** Route `session/request_permission` through Stead's permission groups. Answer a `reject_once` option when no rule allows the call. Answer `cancelled` when the agent offers no reject option, as [Orca](../../harnesses/orca.md) does for unusable answers. Treat the peer agent's own bypass mode as a spawn-time refusal.
8. **Settle.** Treat the prompt response as the only end of the turn. Accept the result only from a schema-valid `yield` call. An `end_turn` with no `yield` fails the child Run.
9. **Stop.** Send `session/cancel`, wait a bounded time for `cancelled`, then kill the process.
10. **Crash.** When the process holding the pipes dies, mark the in-flight turn failed. [Orchestrator.inc](../../harnesses/orchestrator.md) keeps a detached host per session instead. [Silo](../../harnesses/silo.md) rejected that design. Revive later through `session/resume` only if the agent advertises it.

Steer, fork, subagent bounds and per-request usage stay out of the first adapter because stable ACP lacks them.

## Unverified

- Whether `claude-agent-acp` honors `outputFormat` passed through `_meta.claudeCode.options`. Only a fingerprint field was seen.
- Whether disallowing `Agent` and `Task` through `_meta` fully disables Claude subagents.
- Whether the `total_cost_usd` that `claude-agent-acp` reports is list price or zero under a subscription login.
- Whether any native ACP agent other than the two adapters implements `_session/steering`, `subagent_update` or `usage_update`. Their source was not read.
- How each agent behaves on a second `session/prompt` during an open v1 turn. The stable spec does not define it.
- That both peer agents keep credentials only under `CLAUDE_CONFIG_DIR` or `CODEX_HOME`. Only the path helpers were read.
- What the `agent` auth type does inside each peer agent, and how the unstable `providers/*` methods change provider auth.
- Whether `codex-acp` accepts vendor options through `_meta` on `session/new`.
- What a `cancelled` permission outcome means outside a turn cancel.
- Native ACP support claims on the agents page were not checked against each vendor's source.

[^acp-meta]: [ACP v1 stable method table](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/meta.json)

[^acp-meta-unstable]: [ACP v1 unstable method table](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/meta.unstable.json)

[^acp-v2-meta]: [ACP v2 beta method table](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v2/meta.json)

[^acp-v2-changelog]: [ACP v2 schema changelog (2.0.0-beta.8)](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v2/CHANGELOG.md)

[^acp-schema]: [ACP v1 stable JSON schema (schema-v1.39.0)](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/schema.json)

[^acp-schema-unstable]: [ACP v1 unstable JSON schema](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/schema/v1/schema.unstable.json)

[^acp-session-setup]: [ACP v1 session setup](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-setup.mdx)

[^acp-prompt-turn]: [ACP v1 prompt turn](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/prompt-turn.mdx)

[^acp-tool-calls]: [ACP v1 tool calls and permission requests](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/tool-calls.mdx)

[^acp-subagents]: [ACP v1 subagents](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/subagents.mdx)

[^acp-elicitation]: [ACP v1 elicitation](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/elicitation.mdx)

[^acp-config-options]: [ACP v1 session config options](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/session-config-options.mdx)

[^acp-transports]: [ACP v1 transports](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/transports.mdx)

[^acp-auth]: [ACP v1 authentication](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/authentication.mdx)

[^acp-fork]: [ACP v1 draft session fork](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v1/draft/session-fork.mdx)

[^acp-v2-lifecycle]: [ACP v2 draft prompt lifecycle](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/protocol/v2/draft/prompt-lifecycle.mdx)

[^acp-quotas]: [ACP RFD: quotas and limits](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/rfds/quotas-and-limits.mdx)

[^acp-agents]: [ACP agents list](https://github.com/agentclientprotocol/agent-client-protocol/blob/0514d64fa228df0b9def0446829d49046fc2e0f4/docs/get-started/agents.mdx)

[^claude-agent-acp]: [claude-agent-acp adapter source](https://github.com/agentclientprotocol/claude-agent-acp/tree/37be4f3713172c663ab048485f34e683e117bdc7)

[^codex-acp]: [codex-acp adapter source](https://github.com/agentclientprotocol/codex-acp/tree/39db6945183e308712631e1f2ecec94f2ce4139c)

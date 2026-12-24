---
type: Research
title: "Peer agent classes against the child Run contract"
description: "Grades five ways to reach a peer coding agent against the settled subagent contract, and names the map decisions and Stead prerequisites that the grades change."
tags:
  [
    subagents,
    peer-agents,
    child-runs,
    acp,
    codex-app-server,
    agent-sdk,
    a2a,
    meta-harness,
  ]
status: draft
observed:
  date: "2026-12-19"
generated:
  by: "claude-code/claude-fable-5-2"
  at: "2026-12-19"
sources:
  - id: map
    resource: "https://github.com/usestead/stead/issues/1754"
    title: "Map: the way to subagents"
  - id: ticket
    resource: "https://github.com/usestead/stead/issues/2376"
    title: "How each peer agent class fits the child Chat and Run contract"
  - id: vision
    resource: "https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/VISION.md#L144-L149"
    title: "VISION.md: external agents remain executor adapters and north-star work"
  - id: issue-765
    resource: "https://github.com/usestead/stead/issues/765"
    title: "tracking: bounded personal subagent execution"
  - id: adr-claude-login
    resource: "https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-20-claude-subscription-uses-a-stead-held-login.md"
    title: "ADR: A Claude subscription reaches Stead through a login Stead holds"
  - id: codex-spec
    resource: "https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/subscription-access-openai-codex/spec.md"
    title: "OpenSpec subscription-access-openai-codex"
---

# Peer agent classes against the child Run contract

## Summary

The map's subagent decisions assume that Stead's own model loop executes the child Run.[^map]
This study grades five peer agent classes against 17 clauses of that contract.[^ticket]
The five classes are three different relationships: a driven peer, an observed peer, and a remote opaque peer.
Only a driven peer can execute a child Run. Codex App Server and the Claude Agent SDK meet almost every clause.
ACP leaves steer, complete approval, tool restriction, and subagent bounds unspecified. The Codex SDK rules out steer, interrupt, and per-call approval by design.
Only the Claude Agent SDK lets Stead hold the only durable transcript and still resume, through an alpha `SessionStore` that keeps SDK transcript entries and can miss some after a failed append.
Stead has none of the four prerequisites today: a seam for an outside producer of a Reply, a channel from a worker to a long-lived peer process on a Machine, a login per owner, and a held approval.

## Three relationships

**Driven peer.** Stead starts the session, sends every prompt, reads a typed event stream, and answers the peer's requests.
ACP, Codex App Server, the Claude Agent SDK, the Codex SDK, and a headless CLI over a JSON stream belong here.
Each one is a child process beside the Workspace files that speaks framed messages, usually on its standard streams.
Codex App Server also listens on a Unix socket or a WebSocket. The Codex SDK starts one process per turn and closes its stdin.
The two TypeScript SDKs are wrappers that start the vendor CLI binary. They do not run a model loop in the host process ([agent SDKs](./agent-sdks.md)).

**Observed peer.** The peer runs its own interactive session in a terminal, and the host learns its state from lifecycle hooks or the screen.
The host does not own the turn boundary, and the peer's own files are the only transcript ([observed CLI agents](./observed-cli-agents.md)).
Shipyard is the reference: hooks become five states, and prompts reach the agent through a tmux paste with no acknowledgement.

**Remote opaque peer.** An A2A agent runs at a remote URL and hides its reasoning, tools, and delegation by design ([A2A](./a2a.md)).
It never reaches a Stead Workspace or Machine. It behaves as an addressee of a message, not as an executor of a Run.

## Capability matrix

Grades: `N` native, `E` emulated by the host, `I` impossible by design, `?` not found.
`N*` marks a mechanism that upstream labels experimental or unstable.
A cell with two grades gives the best and the worst vendor in that column.
Five clauses have parts that differ, so each part has its own row and its own grade.
The matrix grades each part from the mechanism text in the class file. The [ACP file](./acp.md) grades a whole clause by its weakest part, so its single grades read lower.

| Id   | Clause                            | [ACP](./acp.md) | [Codex App Server](./codex-app-server.md) | [Claude Agent SDK](./agent-sdks.md) | [Codex SDK](./agent-sdks.md) | [Headless CLI stream](./observed-cli-agents.md) | [Observed CLI](./observed-cli-agents.md) | [A2A](./a2a.md) |
| ---- | --------------------------------- | --------------- | ----------------------------------------- | ----------------------------------- | ---------------------------- | ----------------------------------------------- | ---------------------------------------- | --------------- |
| C1   | Spawn                             | N               | N                                         | N                                   | N                            | N                                               | N                                        | ?               |
| C2   | Event stream                      | N               | N                                         | N                                   | N                            | N                                               | E                                        | I               |
| C3a  | Steer at a step boundary          | ?               | N                                         | N                                   | I                            | ?                                               | E                                        | ?               |
| C3b  | Interrupt                         | E               | N                                         | N                                   | I                            | N / ?                                           | E                                        | E               |
| C3c  | Queue after the turn              | E               | N\*                                       | N                                   | E                            | N / E                                           | E                                        | E               |
| C4   | Resume                            | N               | N                                         | N                                   | N                            | N                                               | N                                        | N               |
| C5   | Stop                              | N               | N                                         | N                                   | E                            | N / ?                                           | E                                        | E               |
| C6a  | Decide a call the peer asks about | N               | N                                         | N                                   | I                            | N / E                                           | E                                        | E               |
| C6b  | Every call reaches the host       | ?               | ?                                         | N                                   | I                            | E                                               | E                                        | I               |
| C6c  | Restrict the tool set             | ?               | N\*                                       | N                                   | ?                            | N / ?                                           | N / ?                                    | I               |
| C7   | Validated result                  | E               | N                                         | N                                   | N                            | N                                               | E                                        | E               |
| C8a  | Ask and pause                     | N               | N\*                                       | N                                   | I                            | N / ?                                           | E                                        | N               |
| C8b  | The question survives a restart   | E               | ?                                         | N                                   | E                            | N / ?                                           | E                                        | N               |
| C9   | Revive                            | N               | N                                         | N                                   | N                            | N                                               | N                                        | N               |
| C10  | Usage and cost                    | E               | E                                         | N                                   | E                            | N / E                                           | ?                                        | ?               |
| C11  | Model selection                   | N               | N                                         | N                                   | E                            | E                                               | E                                        | ?               |
| C12a | Fork a peer session               | N\*             | N                                         | N                                   | ?                            | N / ?                                           | N / ?                                    | ?               |
| C12b | Start from host-supplied history  | E               | E                                         | E                                   | ?                            | ?                                               | ?                                        | E               |
| C13  | Transcript authority              | I               | E                                         | E                                   | E                            | E                                               | I                                        | I               |
| C14a | See the peer's subagents          | N               | N                                         | N                                   | N                            | N                                               | E                                        | I               |
| C14b | Bound or disable them             | ?               | N                                         | N                                   | ?                            | N / ?                                           | N / ?                                    | I               |
| C15  | Placement                         | N               | N                                         | N                                   | N                            | N                                               | N                                        | N               |
| C16  | Host tools                        | N               | N\*                                       | N                                   | E                            | N / ?                                           | N                                        | ?               |
| C17  | Provider auth                     | N               | N                                         | N                                   | N                            | N                                               | N                                        | N               |

Five cells need a caveat that the grade hides.

- **C6b on Codex App Server.** Codex never sends the host a command that its sandbox already allows, under any approval policy that was read.
- **C6b on the Claude Agent SDK.** `canUseTool` skips a call that an allow rule approved. A `PreToolUse` hook sees every call, and the grade rests on that hook.
- **C10 on the Claude Agent SDK.** The vendor calls `total_cost_usd` an estimate. It is cumulative and includes the peer's own subagents.
- **C15 on A2A.** The placement is defined, but it is a remote URL with no access to the Workspace.
- **C6a on A2A.** The peer can move a task to `auth-required` and ask the client, and it alone chooses when to ask.

## Findings

**F1. The peer keeps the state that resume needs.**
Codex resumes from rollout files under `CODEX_HOME`. Claude Code resumes from its JSONL on the same machine.
An ACP agent mints the session id and keeps the history that `session/load` replays.
Turning the peer's store off also turns resume and revival off.
Stead can keep `messages.parts` as the record that the owner reads and searches. It cannot be the record that the peer continues from.
The Claude Agent SDK is the one exception. Its alpha `SessionStore` loads a session from a store that the host holds, so that store can be the only durable copy.
It holds SDK transcript entries, not `messages.parts`, and the CLI still writes a local copy during the run ([agent SDKs](./agent-sdks.md)).
The store can also miss entries. After three failed appends the SDK drops the batch and reports `mirror_error`, so the local file can hold entries that the store lacks.

**F2. Reference harnesses use a native wire for the two major peers and ACP for the rest.**
T3 Code runs Codex through `codex app-server`, Claude through the Claude Agent SDK, and Antigravity, Kiro, and fx through one ACP adapter ([Codex App Server](./codex-app-server.md)).
CodexHost and Paseo make the same choice ([ACP](./acp.md)).
The ACP specification has no steer, no output schema, no tool restriction, and no bound on the peer's subagents.
One ACP adapter reaches many agents, and each missing piece becomes a per-agent extension or a host tool.

**F3. Hosts keep their own ids and declare capabilities per adapter.**
T3 Code's provider rules make its own thread and run ids primary and the peer's ids references.
The same rules forbid emulating a missing permission mode by auto-answering approvals.
Waku gates steer on a `supports_steer` flag and falls back to a queued message. Zeron, Omnigent, and Jean declare capabilities per peer.

**F4. A validated result exists everywhere a host drives the turn.**
Codex takes `outputSchema` on `turn/start`. The Claude Agent SDK takes `outputFormat` and ends with `error_max_structured_output_retries` after repeated mismatches.
ACP has no schema, so the host passes an MCP server whose `yield` tool carries one.
In every case the host validates the final object itself.

**F5. The peer's own subagents sit outside the host's tree.**
Codex reports them as `collabAgentToolCall` items and bounds them with `agents.enabled`, `max_depth`, and `max_concurrent_threads_per_session`.
The Claude Agent SDK tags their messages with `parent_tool_use_id` and has depth and concurrency caps.
ACP shows them through `subagent_update` and gives the host no bound. A2A shows nothing.

**F6. Cost is never the provider's bill.**
Codex reports token counts only. Claude reports an estimate. ACP reports an optional cumulative cost. A2A reports nothing.
No class says what a subscription turn cost.

**F7. Pending requests die with the process that holds the pipe.**
T3 Code keeps a pending approval in memory and loses it on restart. Synara's crash continuation excludes Chats that wait on approval.
A question that must survive a restart needs a host tool, or Claude's `PreToolUse` hook that returns `defer`.

**F8. Hooks can control a session, but some fail open by default and their coverage differs per vendor.**
A `PreToolUse` hook can decide a call, and a `Stop` block continues a turn.
A Claude hook that crashes or times out lets the call proceed unless it sets `onFailure: "block"`.
Codex skips hooks the user has not trusted. No hook payload carries token usage, and no vendor lets a hook choose the model.

**F9. An Antigravity SDK exists in Python only.**
`google-antigravity` starts a `localharness` binary and talks to it over a WebSocket. No TypeScript package from Google was found ([agent SDKs](./agent-sdks.md)).
T3 Code reaches Antigravity through ACP.

## What Stead lacks

The [Stead baseline](./stead-baseline.md) cites each item at commit `c6ac00e0ad`.

- **No seam.** `ModelClient` returns an AI SDK stream and takes Stead's own tools and step hooks. `RunExecutor` replaces the whole Run path. Neither serves "produce the next Reply".
- **No channel to a long-lived peer process.** A Machine daemon job starts with stdin closed, so it cannot host a peer that speaks on its standard streams.
  `McpService.OpenSession` relays JSON-RPC lines, but it starts only declared MCP servers and kills the child when the stream closes.
  A daemon job outlives its connection, so it could start a Codex App Server that listens on a socket. No daemon call relays that socket to a worker.
- **No login per owner.** Model credentials are installation-scoped. A peer CLI on a Machine reads one login directory under the daemon's `HOME`, so every owner would share it.
- **No held approval.** `evaluatePermission` is a pure function, but permission groups match exact Stead tool ids and reject an unknown id. No path holds a call while the owner decides.
- **No replay fence for peer side effects.** `outcome_unknown` fires only on a recorded native attempt or MCP dispatch. A redelivered peer turn would run again after the peer changed files.
- **Stored shapes keyed to Stead's requests.** The reply rebuild needs `model.requested`. The Prompt receipt needs a `system_prompt` that Stead rendered. Usage assumes one model per Reply. `runs.model_id` is a NOT NULL catalog id.

Two accepted decisions already touch this ground.
The Claude subscription ADR chose a login that Stead holds, and listed "run the unmodified Claude Code binary as a model wire" as a considered option it did not take.[^adr-claude-login]
The same ADR records that the chosen path conflicts with Anthropic's stated terms, and that the terms allow a sign-in to unmodified Claude Code.
The Codex subscription spec forbids a fallback to "a provider-owned executor".[^codex-spec]
A peer agent that an owner selects on purpose is a different case from a fallback, and the spec does not cover it.

## Effect on the map

### Settled decisions

| Decision                                       | With a driven peer                                                                                                                                                            |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Child Chat with stored lineage                 | Holds. Lineage names Stead ids, and the peer's session id is a reference on the child Chat.                                                                                   |
| Validated `yield` and `needs_input`            | Holds. The mechanism differs per class (F4, F7).                                                                                                                              |
| Revival on `write chat://`                     | Holds while the peer's session state exists, on the Machine or in a host-held store for the Claude Agent SDK (F1). Without it the child restarts from its transcript as text. |
| Steer, interrupt, and queue                    | Holds on Codex App Server and the Claude Agent SDK. Steer degrades to a queued message on ACP (F3).                                                                           |
| Two-stage Stop                                 | Holds. The forced stage kills a process that the Machine daemon owns.                                                                                                         |
| Model roles and failover at request boundaries | Does not apply inside a peer turn. Stead sees no request boundary and cannot switch the model there.                                                                          |
| One model per Reply, a switch opens a Segment  | Holds only if the whole peer turn is one Segment. A peer that routes to several models in one turn breaks the one-model rule.                                                 |
| Durable quota wait                             | Holds where the peer reports a reset. Codex does through `account/rateLimits/*`.                                                                                              |
| Authority is the lower of two permission modes | Maps to a sandbox and approval policy per turn on Codex. Other classes set a mode per session, and each agent defines its own modes.                                          |
| Child permissions never exceed the parent's    | Weaker. Enforcement is the peer's sandbox plus its cooperation (C6), not a check that Stead makes before dispatch.                                                            |
| Fork-mode spawn from the parent's history      | Holds only when parent and child run on the same peer (`thread/fork`, `forkSession`). From Stead history it becomes text in the brief.                                        |
| One append-only owner cost ledger              | Holds if a row can carry tokens with no price, a vendor estimate, or no usage at all (F6).                                                                                    |
| Sender framing in host-authored blocks         | Holds. The block is text in the prompt.                                                                                                                                       |
| A fork's copy of a child is made later         | Needs the peer's own fork operation. Copying `messages.parts` alone yields a child that cannot be revived.                                                                    |

### Open tickets

- **Owner budget for paid fallback and subagent trees.** Sensitive. Its "unknown cost" rule decides whether a peer child can run under a cap at all (F6).
- **Subagent depth, concurrency and tree limits.** Sensitive. A peer child is one node that may fan out unseen. The limit must say whether the adapter disables the peer's subagents, mirrors them, or ignores them (F5).
- **Child Runs as a background job kind.** Not sensitive. `chat_jobs` requires a daemon binding today, and a native child Run has none either, so the ticket already has to settle that.
- **Confirm the blind-spot defaults.** Not sensitive. Item 2 describes the native nudge. A peer's nudge is one more turn, and the retry cap is the peer's own.
- **Child handles in forks**, **forking while the spawning reply is still running**, and **cost ledger rows after account deletion**. Not sensitive for a driven peer.
- The [loop bound for chained Chat writes](https://github.com/usestead/stead/issues/1905) is 100 writes per write chain. A2A carries no hop or provenance field, so Stead has to count an inbound A2A sender itself.

### Timing of stored fields

The baseline tested each pending schema decision by one rule: can rows written before a field existed later get a truthful constant?
Nothing has to exist in the first migration of the subagent work.
Child lineage must exist before the first child row, which the map already plans.
Peer identity on a Run, peer event payloads, and peer attribution on ledger rows must exist before the first peer row, and not earlier.
A job of kind `agent`, new Run status values, and a peer session id are cheap to add later.

## Where each wish lands

| Wish                                         | Relationship  | Lands on                                                                                                                                                                         |
| -------------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agents and subagents through ACP             | Driven        | A peer-executed Run. One adapter reaches many agents and leaves four sub-clauses unspecified.                                                                                    |
| Codex App Server                             | Driven        | A peer-executed Run. Native except for cost, transcript authority, complete approval, question durability, and host-supplied history. Four clauses rest on experimental methods. |
| Claude Agent SDK                             | Driven        | A peer-executed Run. Strong contract, and the binary must run on the Machine.                                                                                                    |
| Codex SDK                                    | Driven        | Nothing that the App Server does not do better. No reference harness uses it.                                                                                                    |
| Antigravity SDK                              | Driven        | No TypeScript SDK. ACP is the route that T3 Code uses.                                                                                                                           |
| CLI agents with hooks, as Shipyard runs them | Observed      | A board of sessions that Stead does not own. VISION rules out a second session system.[^vision]                                                                                  |
| Outside agents through A2A                   | Remote opaque | Chat-to-Chat messaging: an outside sender or addressee, not a subagent.                                                                                                          |

VISION keeps these adapters as north-star compatibility work, and the subagent tracking issue states that it does not require ACP.[^vision][^issue-765]

## Unverified

- Nothing was run. Every grade comes from source or documentation reading in the class files.
- Whether a worker on the host Machine can reach a Codex App Server that a daemon job started on a socket.
- Whether Codex `agents.*` settings can be set per thread, and whether a pending request survives an App Server restart.
- Whether a Claude `SessionStore` accepts a transcript that the host wrote.
- Whether ACP adapters report list price or real cost under a subscription.
- How any peer CLI lays out its login directory when the host redirects it per owner.
- The [T3 Code note](../../harnesses/t3-code.md) pins an older revision than the one read here. It still lists Grok and omits Kiro.

[^map]: [Map: the way to subagents](https://github.com/usestead/stead/issues/1754)

[^ticket]: [How each peer agent class fits the child Chat and Run contract](https://github.com/usestead/stead/issues/2376)

[^vision]: [VISION.md: external agents remain executor adapters and north-star work](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/VISION.md#L144-L149)

[^issue-765]: [tracking: bounded personal subagent execution](https://github.com/usestead/stead/issues/765)

[^adr-claude-login]: [ADR: A Claude subscription reaches Stead through a login Stead holds](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-20-claude-subscription-uses-a-stead-held-login.md)

[^codex-spec]: [OpenSpec subscription-access-openai-codex](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/subscription-access-openai-codex/spec.md)

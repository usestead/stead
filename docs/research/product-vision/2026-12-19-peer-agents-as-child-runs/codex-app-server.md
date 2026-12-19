---
type: Research
title: "Codex App Server as a child Run peer agent"
description: "Grades the 17 child-Run contract clauses against the Codex App Server JSON-RPC protocol and records how T3 Code builds its provider adapters on it."
tags: [peer-agent, subagents, codex, app-server, json-rpc, t3-code]
status: draft
generated:
  by: "claude-code/claude-opus-5-5"
  at: "2026-12-19"
observed:
  date: "2026-12-19"
sources:
  - id: cx-methods
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/common.rs#L552-L1744"
    title: "App Server client request methods"
  - id: cx-server-requests
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/common.rs#L2023-L2065"
    title: "Server-to-client requests: approvals, user input, dynamic tools, token refresh"
  - id: cx-notifications
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/common.rs#L2169-L2293"
    title: "Server notifications"
  - id: cx-thread-start
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L66-L171"
    title: "ThreadStartParams"
  - id: cx-thread-resume
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L405-L445"
    title: "ThreadResumeParams, including the cloud-only history field"
  - id: cx-thread-fork
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L614-L680"
    title: "ThreadForkParams"
  - id: cx-thread-inject
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L1982-L1986"
    title: "ThreadInjectItemsParams"
  - id: cx-thread-lineage
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L1600-L1684"
    title: "thread/list parent and ancestor filters, sub-agent source kinds"
  - id: cx-token-usage
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L2352-L2420"
    title: "ThreadTokenUsage and TokenUsageBreakdown"
  - id: cx-turn-settings
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/turn.rs#L36-L75"
    title: "TurnStatus and experimental turn/settings/update"
  - id: cx-turn-start
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/turn.rs#L187-L330"
    title: "TurnStartParams: model, effort, outputSchema, policies"
  - id: cx-turn-steer
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/turn.rs#L339-L390"
    title: "TurnSteerParams and TurnInterruptParams"
  - id: cx-approval-decisions
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L77-L135"
    title: "Command and file-change approval decisions"
  - id: cx-collab-items
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L507-L540"
    title: "CollabAgentToolCall and SubAgentActivity items"
  - id: cx-collab-tools
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L1280-L1290"
    title: "CollabAgentTool variants"
  - id: cx-dynamic-tool
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L1874-L1960"
    title: "DynamicToolCallParams and response"
  - id: cx-user-input
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L2068-L2122"
    title: "ToolRequestUserInputParams"
  - id: cx-policies
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/shared.rs#L233-L370"
    title: "AskForApproval and SandboxMode"
  - id: cx-login
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/account.rs#L78-L143"
    title: "LoginAccountParams"
  - id: cx-transport
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/src/main.rs#L46-L53"
    title: "codex app-server --listen transports"
  - id: cx-rollout-dirs
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/rollout/src/lib.rs#L99-L100"
    title: "sessions and archived_sessions subdirectories"
  - id: cx-agents-config
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/core/config.schema.json#L43-L80"
    title: "AgentsToml: enabled, max_concurrent_threads_per_session, max_depth"
  - id: cx-readme-human
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/README.md#L9-L20"
    title: "Required human approval and approval replay on reconnect"
  - id: cx-readme-rejoin
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/README.md#L61-L69"
    title: "Rejoining a running thread"
  - id: cx-readme-isolated
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/README.md#L438-L454"
    title: "Isolated dynamic tools"
  - id: cx-readme-env
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/README.md#L855-L872"
    title: "Environment settings and thread/environment/attach"
  - id: cx-daemon
    resource: "https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-daemon/README.md#L1-L30"
    title: "app-server daemon: shared environment, no per-client isolation"
  - id: t3-adapter-iface
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-core/src/server/ProviderAdapter.ts#L130-L1125"
    title: "ProviderAdapterEvent union, ProviderAdapter service, and ProviderAdapterSessionRuntime"
  - id: t3-drivers
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/provider/builtInDrivers.ts#L31-L42"
    title: "Built-in provider drivers"
  - id: t3-providers-doc
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/docs/internals/03_providers.md#L1-L115"
    title: "Provider integration rules"
  - id: t3-codex-args
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/provider/codexLaunchArgs.ts#L19-L27"
    title: "Codex argv starts with app-server"
  - id: t3-codex-modes
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L829-L880"
    title: "T3 runtime modes mapped to Codex approval and sandbox policies"
  - id: t3-codex-pending
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L2712"
    title: "Pending runtime requests held in an in-memory Ref"
  - id: t3-codex-subagents
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L4486-L4512"
    title: "spawnAgent receiver threads registered as T3 subagents"
  - id: t3-codex-usage
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L6021-L6040"
    title: "Token usage folded into provider_turn.updated"
  - id: t3-codex-approval
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L7056-L7110"
    title: "Command approval handler"
  - id: t3-claude
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L90"
    title: "Claude adapter imports the Claude Agent SDK"
  - id: t3-cursor
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-cursor/src/server/CursorAgentSdk.ts#L11"
    title: "Cursor adapter imports @cursor/sdk"
  - id: t3-opencode
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-opencode/src/server/adapter.ts#L11"
    title: "OpenCode adapter imports @opencode-ai/sdk/v2"
  - id: t3-pi
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-pi/src/server/rpc.ts#L216-L223"
    title: "Pi RPC child spawn"
  - id: t3-muse
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-muse/src/server/sdk.ts#L141"
    title: "Muse SDK spawns serve"
  - id: t3-acp-flavors
    resource: "https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-kiro/src/server/adapter.ts#L20"
    title: "Kiro adapter builds makeAcpAdapter (fx, Antigravity, ACP Registry do the same)"
---

# Codex App Server as a child Run peer agent

## Summary

The Codex App Server is a vendor JSON-RPC server that a host drives as a client, and it covers most of the child contract natively.
Thread, turn, steer, interrupt, approval, user-input, fork, and dynamic-tool methods exist as first-class protocol methods.[^cx-methods][^cx-server-requests]
The peer keeps its own durable transcript as rollout files under `CODEX_HOME`, and the only host-supplied-history resume field is marked cloud-only.[^cx-rollout-dirs][^cx-thread-resume]
Usage arrives as token counts without cost, and pending approvals live in the App Server process, so neither the cost ledger nor needs-input durability comes for free.[^cx-token-usage][^cx-readme-human]
Codex spawns its own sub-agents and exposes them as items and threads, and operator config can disable or bound them.[^cx-collab-items][^cx-agents-config]
T3 Code runs Codex through this protocol behind a provider adapter interface and keeps app ids primary, with Codex thread ids as references.[^t3-codex-args][^t3-providers-doc]

## Mechanism

`codex app-server --listen <url>` accepts `stdio://` (the default), `unix://`, `unix://PATH`, `ws://IP:PORT`, or `off`.[^cx-transport]
The client sends `initialize`, then issues requests, and the server sends notifications and server-to-client requests on the same connection.[^cx-methods]
An experimental daemon backs `codex app-server daemon start` for remote clients. All clients of one daemon share the environment it started with.[^cx-daemon]

The session unit is a thread. `thread/start` takes `cwd`, `model`, `approvalPolicy`, `sandbox`, `baseInstructions`, `developerInstructions`, a `config` override map, `ephemeral`, and experimental `dynamicTools`.[^cx-thread-start]
The response carries the thread id. The App Server mints it, so a host stores it as a reference on its own child Run.
`thread/resume`, `thread/fork`, `thread/archive`, `thread/unarchive`, `thread/delete`, `thread/compact/start`, `thread/revert`, `thread/inject_items`, and `thread/read` complete the thread lifecycle.[^cx-methods]

A turn starts with `turn/start` on a thread. It takes `input`, `cwd`, `model`, `effort`, `approvalPolicy`, `sandboxPolicy`, and `outputSchema`, and the overrides stick for later turns.[^cx-turn-start]
`turn/steer` adds input to the active turn and requires `expectedTurnId` to match it. `turn/interrupt` takes the thread and turn ids.[^cx-turn-steer]
A turn ends with `turn/completed` and a `TurnStatus` of `completed`, `interrupted`, or `failed`.[^cx-turn-settings][^cx-notifications]

The server streams `item/started`, `item/completed`, and deltas for agent messages, reasoning, plans, command output, and file changes.[^cx-notifications]
It asks the client through server requests: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/permissions/requestApproval`, `item/tool/requestUserInput`, `mcpServer/elicitation/request`, and `item/tool/call`.[^cx-server-requests]
`serverRequest/resolved` reports that a pending server request was settled.[^cx-notifications]

Rollouts persist as files under the `sessions` and `archived_sessions` subdirectories of `CODEX_HOME`.[^cx-rollout-dirs]
The App Server process runs where its `cwd` resolves. An experimental `thread/environment/attach` lets a trusted stdio host add a prepared remote environment to a running thread.[^cx-readme-env]

## Contract clauses

| Id  | Clause               | Grade    | Mechanism                                                                                                                                                                                                                                                                                                                                                  | Source                                                                      |
| --- | -------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| C1  | Spawn                | native   | `thread/start` with `cwd`, `model`, `developerInstructions`. The brief goes in the first `turn/start` input with `effort`. Effort is a turn field, not a thread field.                                                                                                                                                                                     | [^cx-thread-start][^cx-turn-start]                                          |
| C2  | Event stream         | native   | `item/started` and `item/completed` with typed items (agent message, reasoning, command execution, file change, MCP and dynamic tool calls), plus text, reasoning, and output deltas. Items carry stable ids a host can key its own events on.                                                                                                             | [^cx-notifications][^cx-collab-items]                                       |
| C3  | Delivery             | native   | Steer is `turn/steer` with `expectedTurnId`. Interrupt is `turn/interrupt`. Queue is the experimental `thread/queue/add` and `thread/queue/start`, or the host holds the message until `turn/completed`.                                                                                                                                                   | [^cx-turn-steer][^cx-methods]                                               |
| C4  | Resume               | native   | `thread/resume` by thread id reloads the rollout from `CODEX_HOME`. Rejoining a running thread replays unfinished items on a best-effort basis. A stdio child dies with its host, so a host restart resumes from the rollout, not the live turn.                                                                                                           | [^cx-thread-resume][^cx-readme-rejoin]                                      |
| C5  | Stop                 | native   | Graceful stop is `turn/interrupt`, settled by `turn/completed` with status `interrupted`. Forced stop is the host killing the child process it spawned. A `cancel` approval decision also interrupts the turn.                                                                                                                                             | [^cx-turn-steer][^cx-turn-settings][^cx-approval-decisions]                 |
| C6  | Approvals            | native   | Server requests for commands, file changes, and permissions. Decisions are `accept`, `acceptForSession`, `decline`, `cancel`, plus policy amendments. Policy is `untrusted`, `on-request`, `granular`, or `never`. Sandbox is read-only, workspace-write, or full access. Core maps a timeout to `decline`. Calls the sandbox allows never reach the host. | [^cx-approval-decisions][^cx-policies]                                      |
| C7  | Validated result     | native   | `outputSchema` on `turn/start` constrains the final assistant message of that turn. The host still parses and validates the final `agentMessage` item before it accepts a `yield`.                                                                                                                                                                         | [^cx-turn-start]                                                            |
| C8  | Needs input          | native   | Experimental `item/tool/requestUserInput` with `questions` and `isBlocking`, and `mcpServer/elicitation/request`. Pending requests replay to a reconnecting client. Survival across an App Server process restart: not found.                                                                                                                              | [^cx-user-input][^cx-readme-human]                                          |
| C9  | Revive               | native   | An idle or unloaded thread accepts `thread/resume` and then `turn/start`. Archived threads need `thread/unarchive` first.                                                                                                                                                                                                                                  | [^cx-methods][^cx-thread-resume]                                            |
| C10 | Usage and cost       | emulated | `thread/tokenUsage/updated` reports `total` and `last` breakdowns of input, cached input, cache write, output, and reasoning tokens. No cost field reaches clients. `account/rateLimits/read` and `account/rateLimits/updated` cover subscription windows. The host prices tokens itself.                                                                  | [^cx-token-usage][^cx-methods][^cx-notifications]                           |
| C11 | Model selection      | native   | `model` and `effort` on `turn/start` apply to that turn and later ones. Experimental `turn/settings/update` changes model and effort for later steps of a running turn. `model/list` enumerates models.                                                                                                                                                    | [^cx-turn-start][^cx-turn-settings]                                         |
| C12 | Fork                 | native   | `thread/fork` from a thread id, cut by `lastTurnId` or `beforeTurnId`. Host-supplied history is only `thread/resume.history`, marked for Codex Cloud. A host can emulate it with a fresh thread and `thread/inject_items` of raw Responses items.                                                                                                          | [^cx-thread-fork][^cx-thread-resume][^cx-thread-inject]                     |
| C13 | Transcript authority | emulated | Codex writes its rollout under `CODEX_HOME`. `ephemeral: true` requests no persistence. Stead can keep `messages.parts` authoritative by storing every item, and treat the rollout as a resumable cache.                                                                                                                                                   | [^cx-rollout-dirs][^cx-thread-start]                                        |
| C14 | Nested subagents     | native   | `collabAgentToolCall` items name `spawnAgent`, `sendInput`, `wait`, `closeAgent`, and other tools with `receiverThreadIds`. `subAgentActivity` items carry an `agentPath`. `thread/list` filters by parent or ancestor. Config `agents.enabled`, `max_concurrent_threads_per_session`, and `max_depth` disable or bound them.                              | [^cx-collab-items][^cx-collab-tools][^cx-thread-lineage][^cx-agents-config] |
| C15 | Placement            | native   | The App Server runs beside the files its `cwd` names, over stdio, Unix socket, or WebSocket. Experimental `thread/environment/attach` adds a remote environment that tool calls can target.                                                                                                                                                                | [^cx-transport][^cx-readme-env]                                             |
| C16 | Host tools           | native   | Experimental `dynamicTools` on `thread/start` turn into `item/tool/call` requests to the client. `isolatedDynamicTools` offers only those tools. MCP servers come from config, and `mcpServer/tool/call` calls one directly.                                                                                                                               | [^cx-thread-start][^cx-dynamic-tool][^cx-readme-isolated]                   |
| C17 | Provider auth        | native   | `account/login/start` with `apiKey`, `chatgpt`, `chatgptDeviceCode`, or Bedrock. `chatgptAuthTokens` is marked internal, do not use. Credentials live in `CODEX_HOME`, so a multi-user host needs one `CODEX_HOME` and one process per owner.                                                                                                              | [^cx-login][^cx-daemon]                                                     |

Grading notes:

- C6 covers what the protocol enforces. Under `on-request`, Codex runs sandbox-permitted commands without asking, so Stead's per-tool operator rules cannot gate every call. `untrusted` asks more often. `isolatedDynamicTools` is the only way found to replace the built-in tool set.[^cx-policies][^cx-readme-isolated]
- C6 fails closed in two cited places. A timed-out review maps to `decline`, and a required human approval with no capable client rejects the command.[^cx-approval-decisions][^cx-readme-human]
- C10 is `emulated` because the cost ledger needs a price. The internal `rawResponse/completed` notification carries an `amount`, but its comment marks it internal.[^cx-token-usage]

## Reference harnesses

### T3 Code

T3 Code launches Codex as a child `codex app-server` process with `thread_unload_delay_secs=0`.[^t3-codex-args]
Its provider rules say app ids are primary and provider ids are references. A child provider turn completion must never close a parent run.[^t3-providers-doc]
The same rules forbid emulating a missing permission mode by auto-answering approvals. Adapters must declare only capabilities the provider supports.[^t3-providers-doc]

The adapter interface is an Effect service, `ProviderAdapter`, with `getCapabilities`, `planSelectionTransition`, optional `needsOwnTurn`, and `openSession`.[^t3-adapter-iface]
`openSession` returns a `ProviderAdapterSessionRuntime`. Its required members are `events`, `ensureThread`, `resumeThread`, `startTurn`, `steerTurn`, `interruptTurn`, `respondToRuntimeRequest`, `readThreadSnapshot`, `rollbackThread`, and `forkThread`.[^t3-adapter-iface]
Optional members include `resumeTurn`, `injectHistory`, `compactThread`, `stopTask`, `stopSubagent`, `unloadThread`, `applyModelSelection`, `awaitBackgroundTasks`, `mcpApps`, and `canResumeAfterRestart`.[^t3-adapter-iface]
Adapters emit a closed event union. Members include `turn_item.updated`, `message.updated`, `runtime_request.updated`, `subagent.updated`, `provider_turn.updated`, `steer.updated`, and `turn.terminal`.[^t3-adapter-iface]

| Provider     | Mechanism at `e1fb842`                                         | Source            |
| ------------ | -------------------------------------------------------------- | ----------------- |
| Codex        | Child `codex app-server`, JSON-RPC over stdio                  | [^t3-codex-args]  |
| Claude       | Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) in process | [^t3-claude]      |
| Cursor       | `@cursor/sdk` in a server-side worker                          | [^t3-cursor]      |
| fx           | ACP flavor through `makeAcpAdapter`                            | [^t3-acp-flavors] |
| OpenCode     | `@opencode-ai/sdk/v2` against a T3-managed `opencode serve`    | [^t3-opencode]    |
| Antigravity  | ACP flavor through `makeAcpAdapter`                            | [^t3-acp-flavors] |
| Kiro         | ACP flavor through `makeAcpAdapter`                            | [^t3-acp-flavors] |
| Pi           | Child `pi` process in RPC mode                                 | [^t3-pi]          |
| Muse Code    | `@muse-code/sdk` spawning `serve`                              | [^t3-muse]        |
| ACP Registry | Generic ACP through `makeAcpAdapter`, no default instance      | [^t3-acp-flavors] |

The driver list is `BUILT_IN_DRIVERS`.[^t3-drivers] The [T3 Code note](../../harnesses/t3-code.md) pins an older revision that listed Grok. At `e1fb842` the tree has no `provider-grok` package, and Kiro is new.

How T3 Code handles the clauses on Codex:

- **Session identity.** T3 stores its own thread, run, and node ids in its SQLite event log. Codex thread and turn ids are references on a provider thread record.[^t3-providers-doc]
- **Approvals.** T3 maps four runtime modes onto `approvalPolicy`, `approvalsReviewer`, and `sandboxPolicy`. Supervised is `untrusted` with read-only, and Full access is `granular` with full access.[^t3-codex-modes] Each approval request becomes a T3 runtime request. A `Deferred` in an in-memory `Ref` holds the decision, so a pending approval does not survive a T3 restart.[^t3-codex-approval][^t3-codex-pending]
- **Nested subagents.** A `spawnAgent` collab item registers each receiver thread as a T3 subagent with its prompt, model, and effort. T3 emits `subagent.updated` for it.[^t3-codex-subagents]
- **Usage.** `thread/tokenUsage/updated` accumulates per turn and lands in `provider_turn.updated`. Rate-limit reads feed usage-limit resets.[^t3-codex-usage]
- **Stored versus left in the provider.** T3 keeps the event log, projections, and checkpoints. Codex keeps the model-visible history in its rollout, which `readThreadSnapshot` and `thread/read` reach.

### Other notes that use this class

- [Orca](../../harnesses/orca.md) keeps one persistent `codex app-server` child per session with per-request deadlines. It rejects a request-scoped runner because approvals and streamed turns need a long-lived bidirectional connection. It pins `CODEX_HOME` once per launch and always sends an explicit approval and sandbox policy instead of inheriting resume state.
- [Waku](../../harnesses/waku.md) lists Codex App Server as one of seven transports behind eleven providers. It gates steer on a `supports_steer` flag and falls back to a queued follow-up.
- [Synara](../../harnesses/synara.md) wraps Codex among other runtimes and warns against assuming every peer matches Codex capabilities. Its crash continuation excludes native subagents and chats waiting on approval.
- [CodexHost](../../harnesses/codex-host.md) puts a shim in front of the official App Server so Codex Desktop can render other harnesses. It inverts this direction and is not a host pattern for Stead.
- [Codex CLI](../../harnesses/codex-cli.md) records the thread and turn methods at an older revision and warns that declared methods do not prove reconnect or cancellation under failure.
- The [Codex login study](../../credentials/2026-11-20-codex-login-path.md) covers `chatgptAuthTokens` and the managed App Server login. The [subscription-sharing study](../../credentials/2026-11-20-subscription-sharing.md) limits one subscription login to one person's work.
- [bb](../../harnesses/bb.md), [Jean](../../harnesses/jean.md), and [OpenCodex](../../harnesses/opencodex.md) have no App Server mechanism in their notes. OpenCodex proxies model traffic for Codex and leaves the session protocol alone.

## Smallest adapter

The minimum to run one bounded child task, assuming Stead keeps `messages.parts` authoritative:

1. The Machine daemon spawns `codex app-server` over stdio on the Machine that holds the Workspace, with a `CODEX_HOME` private to the owner.
2. The adapter sends `initialize`, then `thread/start` with the Workspace `cwd`, `model`, `sandbox: workspace-write`, `approvalPolicy: untrusted`, and the brief in `developerInstructions`. It also sends `config` that disables `agents`. The child Run stores the returned thread id as a peer reference.
3. It sends `turn/start` with the brief, `effort`, and `outputSchema` built from the `yield` schema.
4. It appends every `item/completed` as a Run event and writes the matching part. Deltas stream to clients without durable storage.
5. It answers each approval request from the Run permission mode and the operator rules. An unknown request kind, or one arriving after cancellation, gets `decline`.
6. On `turn/completed` with status `completed`, it validates the final `agentMessage` against the schema and records the `yield`. Other statuses fail or cancel the Run.
7. It writes `thread/tokenUsage/updated` `last` values to the cost ledger at Stead's own prices.
8. Stop sends `turn/interrupt` and waits for `turn/completed` with a deadline. After the deadline it kills the process.
9. After a worker or Machine restart, it reloads the thread with `thread/resume` and continues with a new turn. It never replays an input whose turn may have started.

## Unverified

- Whether the `config` map on `thread/start` accepts `agents.enabled` and the thread limits per thread, or only at process start.
- Whether a pending approval or `requestUserInput` survives an App Server process restart. The cited replay covers a client reconnect to a live server.
- Whether `outputSchema` is enforced by the provider or only requested. The source says it constrains the final message, and nothing was run.
- How `ephemeral` threads behave across `thread/resume`. The source implies no persistence, and no test was read.
- Whether `turn/steer` is accepted at a step boundary or mid-step. The protocol only checks `expectedTurnId`.
- Several methods used above are experimental: `dynamicTools`, `isolatedDynamicTools`, `thread/queue/*`, `turn/settings/update`, `requestUserInput`, and `thread/environment/attach`. Clients must opt in at `initialize`.
- The full App Server documentation on `learn.chatgpt.com` was not read. Facts here come from protocol source and the crate README at the pinned commit.
- Nothing in either repository was built or run.

[^cx-methods]: [App Server client request methods](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/common.rs#L552-L1744)

[^cx-server-requests]: [Server-to-client requests](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/common.rs#L2023-L2065)

[^cx-notifications]: [Server notifications](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/common.rs#L2169-L2293)

[^cx-thread-start]: [ThreadStartParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L66-L171)

[^cx-thread-resume]: [ThreadResumeParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L405-L445)

[^cx-thread-fork]: [ThreadForkParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L614-L680)

[^cx-thread-inject]: [ThreadInjectItemsParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L1982-L1986)

[^cx-thread-lineage]: [thread/list lineage filters and source kinds](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L1600-L1684)

[^cx-token-usage]: [ThreadTokenUsage](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L2352-L2420)

[^cx-turn-settings]: [TurnStatus and turn/settings/update](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/turn.rs#L36-L75)

[^cx-turn-start]: [TurnStartParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/turn.rs#L187-L330)

[^cx-turn-steer]: [TurnSteerParams and TurnInterruptParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/turn.rs#L339-L390)

[^cx-approval-decisions]: [Approval decisions](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L77-L135)

[^cx-collab-items]: [CollabAgentToolCall and SubAgentActivity](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L507-L540)

[^cx-collab-tools]: [CollabAgentTool](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L1280-L1290)

[^cx-dynamic-tool]: [DynamicToolCallParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L1874-L1960)

[^cx-user-input]: [ToolRequestUserInputParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L2068-L2122)

[^cx-policies]: [AskForApproval and SandboxMode](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/shared.rs#L233-L370)

[^cx-login]: [LoginAccountParams](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-protocol/src/protocol/v2/account.rs#L78-L143)

[^cx-transport]: [codex app-server --listen](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/src/main.rs#L46-L53)

[^cx-rollout-dirs]: [Rollout subdirectories](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/rollout/src/lib.rs#L99-L100)

[^cx-agents-config]: [AgentsToml](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/core/config.schema.json#L43-L80)

[^cx-readme-human]: [Required human approval](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/README.md#L9-L20)

[^cx-readme-rejoin]: [Rejoining a running thread](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/README.md#L61-L69)

[^cx-readme-isolated]: [Isolated dynamic tools](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/README.md#L438-L454)

[^cx-readme-env]: [Environment settings](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server/README.md#L855-L872)

[^cx-daemon]: [app-server daemon](https://github.com/openai/codex/blob/9df7cb4824b379204d87786667fd2273c89412aa/codex-rs/app-server-daemon/README.md#L1-L30)

[^t3-adapter-iface]: [ProviderAdapter](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-core/src/server/ProviderAdapter.ts#L130-L1125)

[^t3-drivers]: [Built-in provider drivers](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/provider/builtInDrivers.ts#L31-L42)

[^t3-providers-doc]: [Provider integration rules](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/docs/internals/03_providers.md#L1-L115)

[^t3-codex-args]: [Codex argv](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/provider/codexLaunchArgs.ts#L19-L27)

[^t3-codex-modes]: [Codex runtime modes](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L829-L880)

[^t3-codex-pending]: [Pending runtime requests](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L2712)

[^t3-codex-subagents]: [Codex subagent registration](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L4486-L4512)

[^t3-codex-usage]: [Codex token usage](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L6021-L6040)

[^t3-codex-approval]: [Codex command approval](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L7056-L7110)

[^t3-claude]: [Claude Agent SDK import](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L90)

[^t3-cursor]: [Cursor SDK import](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-cursor/src/server/CursorAgentSdk.ts#L11)

[^t3-opencode]: [OpenCode SDK import](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-opencode/src/server/adapter.ts#L11)

[^t3-pi]: [Pi RPC spawn](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-pi/src/server/rpc.ts#L216-L223)

[^t3-muse]: [Muse serve](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-muse/src/server/sdk.ts#L141)

[^t3-acp-flavors]: [Kiro ACP adapter](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/packages/provider-kiro/src/server/adapter.ts#L20)

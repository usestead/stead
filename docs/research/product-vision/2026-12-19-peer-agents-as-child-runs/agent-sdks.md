---
type: Research
title: "Vendor agent SDKs as executors of child Runs"
description: "Grades the Claude Agent SDK and the Codex TypeScript SDK against Stead's 17 child-Run contract clauses, and records that both are subprocess wrappers around their vendor CLI."
tags:
  [
    product-vision,
    subagents,
    peer-agents,
    agent-sdk,
    claude-agent-sdk,
    codex-sdk,
    antigravity,
  ]
status: draft
generated:
  by: "claude-code/claude-opus-5-5"
  at: "2026-12-19"
observed:
  date: "2026-12-19"
sources:
  - id: cas-dts
    resource: "https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.353/sdk.d.ts"
    title: "Claude Agent SDK 0.3.353 type declarations (line anchors below refer to this file)"
  - id: cas-pkg
    resource: "https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.353/package.json#L67-L109"
    title: "Per-platform native binary optional dependencies and claudeCodeVersion 2.1.353"
  - id: cas-tag
    resource: "https://github.com/anthropics/claude-agent-sdk-typescript/tree/147a07e58f674d0bc4071bcad7f0b8afbc468a1b"
    title: "TypeScript SDK repository at tag v0.3.353"
  - id: cas-overview
    resource: "https://code.claude.com/docs/en/agent-sdk/overview"
    title: "Vendor page: the SDK runs the Claude Code binary, and the claude.ai login note"
  - id: cas-sessions
    resource: "https://code.claude.com/docs/en/agent-sdk/sessions"
    title: "Vendor page: session files, resume, fork, and resume across hosts"
  - id: cas-perms
    resource: "https://code.claude.com/docs/en/agent-sdk/permissions"
    title: "Vendor page: six-step permission evaluation and permission modes"
  - id: cas-input
    resource: "https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode"
    title: "Vendor page: streaming input, priority, and interrupt"
  - id: cas-subagents
    resource: "https://code.claude.com/docs/en/agent-sdk/subagents"
    title: "Vendor page: subagents, parent_tool_use_id, depth and concurrency caps"
  - id: cas-structured
    resource: "https://code.claude.com/docs/en/agent-sdk/structured-outputs"
    title: "Vendor page: json_schema output, StructuredOutput tool, and retry failure"
  - id: cas-defer
    resource: "https://code.claude.com/docs/en/hooks#defer-a-tool-call-for-later"
    title: "Vendor page: PreToolUse defer ends the turn with tool_deferred"
  - id: cas-quickstart
    resource: "https://code.claude.com/docs/en/agent-sdk/quickstart#setup"
    title: "Vendor page: API key, Bedrock, Vertex, and Foundry authentication"
  - id: claude-plan
    resource: "https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan"
    title: "Anthropic help: Agent SDK use with a Claude plan, as recorded in the credentials note"
  - id: cx-exec
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/exec.ts#L95-L221"
    title: "Codex TS SDK spawns codex exec --experimental-json and ends stdin after the prompt"
  - id: cx-codex
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/codex.ts#L25-L36"
    title: "startThread and resumeThread, threads persisted in ~/.codex/sessions"
  - id: cx-types
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/items.ts#L120-L235"
    title: "Thread items, including collab_tool_call and sub_agent_activity"
  - id: cx-options
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/threadOptions.ts#L17-L30"
    title: "ThreadOptions: model, sandbox, workingDirectory, effort, approvalPolicy"
  - id: cx-turn
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/turnOptions.ts#L10-L12"
    title: "TurnOptions: outputSchema and AbortSignal"
  - id: cx-usage
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/events.ts#L21-L38"
    title: "Usage carries token counts on turn.completed"
  - id: cx-clientopts
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/codexOptions.ts#L8-L26"
    title: "CodexOptions: apiKey, config overrides, and env replacing process.env"
  - id: cx-approval
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/exec/src/approval_warning.rs#L1-L28"
    title: "codex exec immediately rejects approval requests"
  - id: cx-py
    resource: "https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/python/src/openai_codex/client.py#L215-L272"
    title: "Codex Python SDK is a JSON-RPC client for codex app-server over stdio"
  - id: ag-readme
    resource: "https://github.com/google-antigravity/antigravity-sdk-python/blob/97c5c53d0741c601ea8c2401497cad3b5ee8dc98/README.md"
    title: "Google Antigravity SDK: Python, with a compiled runtime binary in the wheel"
  - id: ag-config
    resource: "https://github.com/google-antigravity/antigravity-sdk-python/blob/97c5c53d0741c601ea8c2401497cad3b5ee8dc98/google/antigravity/connections/local/local_connection_config.py#L208-L245"
    title: "LocalAgentConfig fields: tools, policies, subagents, conversation_id, response_schema"
---

# Vendor agent SDKs as executors of child Runs

## Summary

Both TypeScript SDKs that matter to Stead are subprocess wrappers. `@anthropic-ai/claude-agent-sdk` spawns a bundled native Claude Code binary and drives it over a stdio control protocol.[^cas-overview][^cas-pkg] `@openai/codex-sdk` spawns one `codex exec --experimental-json` process per turn.[^cx-exec] Neither runs the model loop inside the Node worker, so built-in file and shell tools run wherever the binary runs. The Claude Agent SDK covers most clauses natively, including per-message steer, interrupt, and queue, approval callbacks, deferred questions that survive a restart, and fork. The Codex TypeScript SDK is a batch wrapper: it rejects every approval, cannot steer, and reports tokens without cost.[^cx-approval]

## Mechanism

**Claude Agent SDK.** Version 0.3.353 pins Claude Code 2.1.353 and lists one native binary package per platform as an optional dependency.[^cas-pkg] The vendor overview calls it "a library that runs the Claude Code binary".[^cas-overview] `query({ prompt, options })` returns a `Query` async generator of `SDKMessage`. `prompt` is a string or an `AsyncIterable<SDKUserMessage>` for streaming input.[^cas-dts] `Query` also carries control methods: `interrupt()`, `setModel()`, `setPermissionMode()`, `applyFlagSettings()`, `stopTask()`, and `close()`.[^cas-dts] `close()` terminates the child process. `spawnClaudeCodeProcess` replaces the spawn so the binary can run in a VM, a container, or a remote host.[^cas-dts]

The peer agent owns the session id. The init system message and every result carry `session_id`. `sessionId` lets the host preset a UUID for a new session.[^cas-sessions][^cas-dts] Transcripts are JSONL files under `~/.claude/projects/<encoded-cwd>/`, or under `$CLAUDE_CONFIG_DIR/projects/`.[^cas-sessions] A resume needs the file on the same machine, or a `SessionStore` mirror.[^cas-sessions]

**Codex TypeScript SDK.** `Codex.startThread()` returns a `Thread`. Each `run()` or `runStreamed()` spawns `codex exec --experimental-json`, writes the prompt to stdin, and closes stdin.[^cx-exec] The child reads JSONL events until it exits. A thread with an id adds `resume <id>`.[^cx-exec] The peer agent owns the thread id, which arrives in `thread.started`. Threads persist in `~/.codex/sessions`.[^cx-codex] `codex exec` itself runs an in-process app server and rejects any approval request it receives.[^cx-approval]

The Codex Python SDK uses a different transport. It is a JSON-RPC client for `codex app-server` over stdio, with `steer()`, `interrupt()`, and `thread_fork()`.[^cx-py] The TypeScript package has no app-server client. A Node host that wants app-server semantics speaks the app-server protocol itself, which the app-server row of this study covers.

**Antigravity SDK.** Google ships `google-antigravity` 0.1.24 on PyPI, from `google-antigravity/antigravity-sdk-python`. It is Python only. The README says it relies on a compiled runtime binary in the platform wheel.[^ag-readme] The in-repo [Antigravity CLI note](../../harnesses/antigravity-cli.md) records that the SDK starts a `localharness` binary and talks to it over a WebSocket after a protobuf handshake. `LocalAgentConfig` takes Python `tools`, `policies`, `hooks`, `subagents`, `mcp_servers`, `conversation_id`, `save_dir`, `response_schema`, and `budget_config`.[^ag-config] No TypeScript Antigravity SDK was found on npm or in the `google-antigravity` GitHub organization. The npm package `antigravity-sdk` is a community IDE-extension library, not Google's. This study does not grade Antigravity clause by clause.

## Contract clauses

Cells name the Claude Agent SDK as "Claude" and the Codex TypeScript SDK as "Codex". `cas-dts` line numbers refer to `sdk.d.ts` 0.3.353.

| Id  | Clause               | Grade                                                                          | Mechanism                                                                                                                                                                                                                                                                                                                              | Source                            |
| --- | -------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| C1  | Spawn                | Claude: native. Codex: native.                                                 | Claude: `query()` with `cwd`, `model`, `effort`, `systemPrompt`, `additionalDirectories` (L1731-L2800). Codex: `startThread({ workingDirectory, model, modelReasoningEffort, sandboxMode })`.                                                                                                                                          | [^cas-dts][^cx-options]           |
| C2  | Event stream         | Claude: native. Codex: native.                                                 | Claude: `SDKAssistantMessage` per content block, thinking blocks, tool results as `SDKUserMessage`, partial deltas with `includePartialMessages`. Codex: `item.started`, `item.updated`, `item.completed` for `agent_message`, `reasoning`, `command_execution`, `file_change`, `mcp_tool_call`.                                       | [^cas-dts][^cx-types]             |
| C3  | Delivery             | Claude: native. Codex: impossible for steer and interrupt, emulated for queue. | Claude: `SDKUserMessage.priority` `next` reads at the next step boundary, `later` queues a new turn, `now` interrupts (L7677). Codex: stdin closes after the prompt, so only a later `run()` delivers.                                                                                                                                 | [^cas-input][^cx-exec]            |
| C4  | Resume               | Claude: native. Codex: native.                                                 | Claude: `resume: <session_id>` reloads the JSONL transcript on the same machine, or from a `SessionStore` mirror, which can miss entries after a failed append. Codex: `resumeThread(id)` runs `exec resume <id>` against `~/.codex/sessions`. Both lose an in-flight turn on a crash.                                                 | [^cas-sessions][^cx-codex]        |
| C5  | Stop                 | Claude: native. Codex: forced only.                                            | Claude: `interrupt()` ends the turn with an `error_during_execution` result and keeps the session. `close()` kills the child. Codex: `signal` aborts the spawn and kills the child. The generator throws `Codex Exec exited with signal`.                                                                                              | [^cas-input][^cas-dts][^cx-exec]  |
| C6  | Approvals            | Claude: native, with gaps. Codex: impossible per call.                         | Claude: `canUseTool` decides calls no earlier step resolves. Reads in cwd, read-only Bash, `Agent`, and `allowedTools` never reach it. A `PreToolUse` hook sees every call. `disallowedTools`, `tools`, and `dontAsk` restrict and fail closed. Codex: only `approvalPolicy` and `sandboxMode`. `exec` rejects every approval request. | [^cas-perms][^cx-approval]        |
| C7  | Validated result     | Claude: native. Codex: native request, host validation.                        | Claude: `outputFormat: { type: "json_schema" }` re-prompts on mismatch and ends with `error_max_structured_output_retries`. Codex: `outputSchema` becomes `--output-schema`. No enforcement was read, so the host validates `agent_message` text.                                                                                      | [^cas-structured][^cx-turn]       |
| C8  | Needs input          | Claude: native. Codex: impossible inside a turn, emulated across turns.        | Claude: `AskUserQuestion` reaches `canUseTool`. A `PreToolUse` hook returning `defer` ends the turn with `stop_reason: "tool_deferred"` and `deferred_tool_use`. Resume re-fires the hook. Codex: the host prompts the peer to end the turn with a question, then resumes.                                                             | [^cas-defer][^cas-dts]            |
| C9  | Revive               | Claude: native. Codex: native.                                                 | Claude: `resume` with a new prompt. Codex: `resumeThread(id).run(input)`.                                                                                                                                                                                                                                                              | [^cas-sessions][^cx-codex]        |
| C10 | Usage and cost       | Claude: native, estimated. Codex: tokens only.                                 | Claude: result `modelUsage` and `total_cost_usd` are cumulative per `query()` and include subagents. The vendor calls them estimates. Read the latest result, do not sum. Codex: `turn.completed.usage` has input, cached, cache-write, output, and reasoning tokens. Subscription billing is not reported by either.                  | [^cas-dts][^cx-usage]             |
| C11 | Model selection      | Claude: native. Codex: per turn emulated, mid-turn impossible.                 | Claude: `model` and `effort` at start, `setModel()` and `applyFlagSettings({ effortLevel })` mid-session (L3482, L3544). Codex: options bind at `startThread`. A host changes model by `resumeThread(id, { model })` before the next turn.                                                                                             | [^cas-dts][^cx-options]           |
| C12 | Fork                 | Claude: native from a session, emulated from host history. Codex: not found.   | Claude: `resume` plus `forkSession: true`, or `resumeSessionAt` to cut at an entry. A `SessionStore` adapter can materialize a host-written transcript. Codex: the TS SDK exposes no fork. The Python SDK has `thread_fork()`.                                                                                                         | [^cas-sessions][^cas-dts][^cx-py] |
| C13 | Transcript authority | Claude: emulated. Codex: emulated.                                             | Claude: the CLI always writes local JSONL unless `persistSession: false`, which disables resume. `SessionStore` mirrors after the local write and is alpha. Codex: rollouts in `CODEX_HOME`. The host can store events itself but the peer keeps its own copy.                                                                         | [^cas-dts][^cx-codex]             |
| C14 | Nested subagents     | Claude: native. Codex: visible, bounds not found.                              | Claude: `agents` defines subagents, messages carry `parent_tool_use_id` and `agent_id`, depth and concurrency env caps, `maxBudgetUsd` covers the tree, `disallowedTools: ["Agent"]` removes the tool. Codex: `collab_tool_call` and `sub_agent_activity` items.                                                                       | [^cas-subagents][^cx-types]       |
| C15 | Placement            | Claude: native subprocess, remotable. Codex: local subprocess.                 | Both binaries must run beside the files. Claude: `spawnClaudeCodeProcess` relays stdio to a VM, container, or remote host. Codex: `codexPathOverride` points at the executable. A wrapper script is the only remoting seam.                                                                                                            | [^cas-dts][^cx-exec]              |
| C16 | Host tools           | Claude: native. Codex: emulated.                                               | Claude: `createSdkMcpServer` runs tools in the host process, plus stdio, SSE, and HTTP MCP servers. `toolAliases` redirects a built-in name to an MCP tool. Codex: `config` overrides reach the CLI's MCP configuration. No in-process tools.                                                                                          | [^cas-dts][^cx-clientopts]        |
| C17 | Provider auth        | Claude: native. Codex: native.                                                 | Claude: `ANTHROPIC_API_KEY`, Bedrock, Vertex, Foundry, and Claude Platform on AWS. Codex: `apiKey` becomes `CODEX_API_KEY`, otherwise stored login under `CODEX_HOME`. A multi-user host isolates `env` and config dir per owner.                                                                                                      | [^cas-quickstart][^cx-clientopts] |

Three grades depend on each other. C13 trades against C4 and C9 for Claude: making Stead the only durable store with `persistSession: false` removes resume and revive. C6 for Claude needs a `PreToolUse` hook, not only `canUseTool`, because rule and mode approvals skip the callback.[^cas-perms] The Claude SDK loads `user`, `project`, and `local` settings when `settingSources` is omitted (L2586-L2601). Repository `.claude/settings.json` allow rules and hooks then pre-approve calls, so an adapter passes `settingSources: []`.[^cas-dts]

Anthropic's overview says third-party developers may not offer claude.ai login for products built on the SDK without prior approval.[^cas-overview] A separate Anthropic help article, recorded in the [subscription OAuth note](../../credentials/2026-11-20-claude-subscription-oauth.md), says Agent SDK usage still draws from subscription limits.[^claude-plan] The two statements address different questions. This study does not reconcile them. No OpenAI statement on ChatGPT login inside third-party products was found.

## Reference harnesses

| Note                                           | Class used                                                                     | Session identity and resume                                                                                                                | Approvals                                                                                                                                                    | Nested subagents and usage                                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| [T3 Code](../../harnesses/t3-code.md)          | Claude Agent SDK `query`. Codex through `codex app-server`, not the Codex SDK. | T3 owns the thread and an event log. Provider sessions sit beneath it.                                                                     | Per-thread mode mapped onto the provider. Claude can still ask in Full access when its own settings require it.                                              | Not recorded.                                                                                              |
| [Orca](../../harnesses/orca.md)                | Claude Agent SDK with an Orca-supplied spawn. Codex app-server.                | Orca supervises the child for pid and exit proof. It rejects a request-scoped Codex runner because approvals need a long-lived connection. | Prompt answering is part of the adapter contract.                                                                                                            | Not recorded.                                                                                              |
| [OpenBot](../../harnesses/openbot.md)          | Claude Agent SDK `query` with `strictMcpConfig: true`.                         | A SQLite row stores the external session id, model, and effort.                                                                            | Full reach allows everything except `AskUserQuestion` in `canUseTool`. Workspace mode adds a `PreToolUse` hook and the SDK sandbox with `failIfUnavailable`. | Not recorded.                                                                                              |
| [openfabriq](../../harnesses/openfabriq.md)    | Claude Agent SDK 0.3.318.                                                      | Per-run sessions.                                                                                                                          | `dontAsk`, project settings only, hooks disabled, only engine MCP servers.                                                                                   | `maxBudgetUsd` per run. A missing cost is charged the whole budget.                                        |
| [Clawboo](../../harnesses/clawboo.md)          | Claude Agent SDK and raw `codex exec`.                                         | Not recorded.                                                                                                                              | `bypassPermissions` for Claude and `--dangerously-bypass-approvals-and-sandbox` for Codex. The host is not the approval authority.                           | Opt-in budget cap.                                                                                         |
| [Delta](../../harnesses/delta.md)              | Claude Agent over ACP, built on the Claude Agent SDK.                          | Each execution machine keeps its own Claude session.                                                                                       | Not recorded.                                                                                                                                                | A subagent handoff keeps 100,000 characters of history.                                                    |
| [Claude Code](../../harnesses/claude-code.md)  | Python Agent SDK source.                                                       | Resume selection happens before spawn, so a host needs the exact session id.                                                               | Callback receives tool-use id and agent id. An allow may change the input.                                                                                   | The SDK tracks task starts and terminal notifications. A result frame does not mean all children finished. |
| [CodeBuddy Code](../../harnesses/codebuddy.md) | Tencent Agent SDK with the same subprocess shape.                              | cwd-keyed JSONL session files.                                                                                                             | A missing `canUseTool` denies the call.                                                                                                                      | `Options.agents` forwards subagent definitions.                                                            |

No note in `docs/research/harnesses/` uses `@openai/codex-sdk`. Every host that runs Codex uses `codex app-server` or raw `codex exec`. Orca's stated reason is the deciding one: approvals and streamed turns need a bidirectional long-lived connection.

Other peers ship embeddable surfaces too. This table records the surface without grading it.

| Peer           | Embeddable surface                                                                       | Source                                                                               |
| -------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| OpenCode       | `@opencode-ai/sdk` 1.19.6 over HTTP to `opencode serve`.                                 | npm registry, [T3 Code](../../harnesses/t3-code.md)                                  |
| GitHub Copilot | `@github/copilot-sdk` 1.0.34, "programmatic control of GitHub Copilot CLI via JSON-RPC". | npm registry, [GitHub Copilot CLI](../../harnesses/github-copilot-cli.md)            |
| Cursor         | `@cursor/sdk` 1.6.1, "TypeScript SDK for Cursor agents". T3 attaches server-side.        | npm registry, [T3 Code](../../harnesses/t3-code.md)                                  |
| pi             | In-process `sdk.ts` and a `pi --mode rpc` child.                                         | [pi-mono](../../harnesses/pi-mono.md), [Earendil Pi](../../harnesses/earendil-pi.md) |
| Antigravity    | Python `google-antigravity` over a `localharness` WebSocket.                             | [Antigravity CLI](../../harnesses/antigravity-cli.md)                                |

## Smallest adapter

The Claude Agent SDK is the only one of the three that fits one bounded child task without a second protocol. The minimum a Stead worker needs:

1. Spawn with `query()` and a streaming-input generator. Pass `cwd`, `model`, `effort`, `settingSources: []`, `permissionMode: "dontAsk"` or `"default"`, and a per-owner `env` with its own `CLAUDE_CONFIG_DIR` and credential.
2. Set `outputFormat` to the `yield` schema. Treat a completed result without `structured_output` or with `is_error` as a failed child. A result that carries `deferred_tool_use` is a question, not a failure.
3. Register a `PreToolUse` hook that maps each call to Stead's permission decision. Return `defer` for `AskUserQuestion`, then store `deferred_tool_use` as `needs_input`. By the vendor page, a non-interactive run offers `AskUserQuestion` only when it has a permission host, such as a `canUseTool` callback, and the resumed run needs the same host.[^cas-defer]
4. Persist each `SDKMessage` as a Run event before acknowledging it. Persist `session_id` on the child Run from the init message.
5. Map steer, queue, and interrupt to `priority` `next`, `later`, and `now`. Map graceful stop to `interrupt()` and forced stop to `close()`.
6. Record the latest result's `modelUsage` and `total_cost_usd` as an estimate. Cap spend with `maxBudgetUsd`.
7. Disable nesting with `disallowedTools: ["Agent"]` until Stead models grandchildren.
8. On worker restart, call `query({ resume: session_id })` on the same machine. After a deferred question, resume without a prompt, and have the hook return `allow` with the answer in `updatedInput`.

Step 8 is the binding constraint. The session file lives with the binary, so either the binary runs on the Machine that holds the Workspace, through `spawnClaudeCodeProcess`, or Stead accepts that a child is pinned to one worker host. The alpha `SessionStore` is a third route: the SDK can load session messages from a store that the host holds instead of the local filesystem.[^cas-dts] That store can miss entries: after three failed appends the SDK drops the batch and emits `mirror_error`.[^cas-dts]

The Codex TypeScript SDK supports only a fire-and-forget child: `startThread`, one `run()` with `outputSchema`, `approvalPolicy: "never"` inside a `workspace-write` sandbox, and `resumeThread` for revive. Owner approvals, steer, and `needs_input` inside a turn require the app server.

## Unverified

- Whether `codex exec --output-schema` validates the final message or only passes the schema to the model was not read in `codex-rs/exec`.
- Whether Codex `config` overrides can bound or disable `spawn_agent` was not checked.
- The exact `config` key that adds an MCP server to `codex exec` was not read. C16 for Codex rests on the CLI's general config override.
- The stdio control protocol inside the Claude binary was not read. `sdk.mjs` is minified, and its spawn site was only located.
- Several Claude behaviors are gated on Claude Code versions at or below 2.1.302 in the vendor pages. SDK 0.3.353 bundles 2.1.353, so they should apply. Nothing was run.
- `SessionStore` loading a transcript the host wrote from its own events, rather than one the CLI wrote, was not tested.
- Whether `persistSession: false` also drops subagent transcripts and deferred-tool state was not checked.
- The Antigravity SDK's resume, approval, and usage paths were not graded.

[^cas-dts]: [Claude Agent SDK 0.3.353 type declarations (line anchors below refer to this file)](https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.353/sdk.d.ts)

[^cas-pkg]: [Per-platform native binary optional dependencies and claudeCodeVersion 2.1.353](https://unpkg.com/@anthropic-ai/claude-agent-sdk@0.3.353/package.json#L67-L109)

[^cas-overview]: [Vendor page: the SDK runs the Claude Code binary, and the claude.ai login note](https://code.claude.com/docs/en/agent-sdk/overview)

[^cas-sessions]: [Vendor page: session files, resume, fork, and resume across hosts](https://code.claude.com/docs/en/agent-sdk/sessions)

[^cas-perms]: [Vendor page: six-step permission evaluation and permission modes](https://code.claude.com/docs/en/agent-sdk/permissions)

[^cas-input]: [Vendor page: streaming input, priority, and interrupt](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode)

[^cas-subagents]: [Vendor page: subagents, parent_tool_use_id, depth and concurrency caps](https://code.claude.com/docs/en/agent-sdk/subagents)

[^cas-structured]: [Vendor page: json_schema output, StructuredOutput tool, and retry failure](https://code.claude.com/docs/en/agent-sdk/structured-outputs)

[^cas-defer]: [Vendor page: PreToolUse defer ends the turn with tool_deferred](https://code.claude.com/docs/en/hooks#defer-a-tool-call-for-later)

[^cas-quickstart]: [Vendor page: API key, Bedrock, Vertex, and Foundry authentication](https://code.claude.com/docs/en/agent-sdk/quickstart#setup)

[^claude-plan]: [Anthropic help: Agent SDK use with a Claude plan, as recorded in the credentials note](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)

[^cx-exec]: [Codex TS SDK spawns codex exec --experimental-json and ends stdin after the prompt](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/exec.ts#L95-L221)

[^cx-codex]: [startThread and resumeThread, threads persisted in ~/.codex/sessions](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/codex.ts#L25-L36)

[^cx-types]: [Thread items, including collab_tool_call and sub_agent_activity](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/items.ts#L120-L235)

[^cx-options]: [ThreadOptions: model, sandbox, workingDirectory, effort, approvalPolicy](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/threadOptions.ts#L17-L30)

[^cx-turn]: [TurnOptions: outputSchema and AbortSignal](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/turnOptions.ts#L10-L12)

[^cx-usage]: [Usage carries token counts on turn.completed](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/events.ts#L21-L38)

[^cx-clientopts]: [CodexOptions: apiKey, config overrides, and env replacing process.env](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/typescript/src/codexOptions.ts#L8-L26)

[^cx-approval]: [codex exec immediately rejects approval requests](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/exec/src/approval_warning.rs#L1-L28)

[^cx-py]: [Codex Python SDK is a JSON-RPC client for codex app-server over stdio](https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/sdk/python/src/openai_codex/client.py#L215-L272)

[^ag-readme]: [Google Antigravity SDK: Python, with a compiled runtime binary in the wheel](https://github.com/google-antigravity/antigravity-sdk-python/blob/97c5c53d0741c601ea8c2401497cad3b5ee8dc98/README.md)

[^ag-config]: [LocalAgentConfig fields: tools, policies, subagents, conversation_id, response_schema](https://github.com/google-antigravity/antigravity-sdk-python/blob/97c5c53d0741c601ea8c2401497cad3b5ee8dc98/google/antigravity/connections/local/local_connection_config.py#L208-L245)

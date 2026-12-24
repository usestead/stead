---
type: Research
title: "A2A peer agents as child Runs"
description: "Grades the settled subagent contract against a remote peer agent reached over Agent2Agent 1.0, and maps inbound A2A messages onto the write chat:// decisions."
tags: [a2a, subagents, peer-agents, child-runs, write-chat]
status: draft
observed:
  date: "2026-12-19"
  revision: "3303592588e388e62e0f69f701af531d2f4e3991"
generated:
  by: "claude-code/claude-opus-5-5"
  at: "2026-12-19"
sources:
  - id: spec-intro
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L13-L41"
    title: "A2A specification v1.0.1 tag: introduction and Opaque Execution principle"
  - id: spec-ops
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L147-L312"
    title: "A2A core operations: send, stream, get, list, cancel, subscribe"
  - id: spec-exec-mode
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L438-L496"
    title: "A2A execution mode, history length, service parameters, idempotency"
  - id: spec-multiturn
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L565-L645"
    title: "A2A asynchronous processing, capability validation, contextId and taskId semantics"
  - id: spec-delivery
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L646-L705"
    title: "A2A polling, streaming, and push notification delivery"
  - id: spec-messages
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L747-L764"
    title: "A2A messages, artifacts, and history persistence"
  - id: spec-push
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L842-L889"
    title: "A2A push notification payload and delivery guarantees"
  - id: spec-extensions
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L998-L1141"
    title: "A2A extension declaration, extension points, and versioning"
  - id: spec-structured
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L1753-L1818"
    title: "A2A structured data exchange example"
  - id: spec-auth
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L1871-L1981"
    title: "A2A authentication, in-task authorization, and Agent Card discovery"
  - id: spec-authz-scope
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L3073-L3102"
    title: "A2A data access and authorization scoping"
  - id: proto-service
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/specification/a2a.proto#L19-L140"
    title: "A2A service RPCs and HTTP+JSON routes"
  - id: proto-task
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/specification/a2a.proto#L143-L322"
    title: "A2A SendMessageConfiguration, Task, TaskState, Part, Message, Artifact, update events"
  - id: proto-card
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/specification/a2a.proto#L336-L466"
    title: "A2A AgentInterface, AgentCard, AgentCapabilities, AgentExtension, AgentSkill"
  - id: proto-send-request
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/specification/a2a.proto#L648-L658"
    title: "A2A SendMessageRequest with tenant and metadata"
  - id: ext-topic
    resource: "https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/topics/extensions.md#L18-L67"
    title: "A2A extension scope, example extensions, and governance"
  - id: ext-structured-input
    resource: "https://github.com/a2aproject/experimental-ext-structured-input/blob/ed844541803ad096dc2e12e084a29d761d91b44e/README.md"
    title: "Experimental Structured Input extension"
  - id: ext-media-type-schemas
    resource: "https://github.com/a2aproject/experimental-ext-media-type-schemas/blob/5172cb2c4dced479c27fffd7c51bdfc355a9bb5e/README.md"
    title: "Experimental Media Type Schemas extension"
  - id: ext-collaborative-task
    resource: "https://github.com/a2aproject/experimental-ext-collaborative-task/blob/3e03eebf844e2593bc1288929a68e5735e52c58a/README.md"
    title: "Experimental Collaborative Task and Shared Task extensions"
  - id: qwen-a2a-doc
    resource: "https://github.com/QwenAudio/qwen-audio-agent/blob/94d6cd372379f9c889ea8d6f6190e4cd45122adb/docs/reference/a2a-backend-adapter.md"
    title: "qwen-audio-agent A2A Backend Adapter reference"
  - id: qwen-a2a-src
    resource: "https://github.com/QwenAudio/qwen-audio-agent/blob/94d6cd372379f9c889ea8d6f6190e4cd45122adb/server/src/agent/a2a/backend-adapter.mjs#L400-L430"
    title: "qwen-audio-agent A2A adapter message construction"
  - id: qwen-a2a-src-active
    resource: "https://github.com/QwenAudio/qwen-audio-agent/blob/94d6cd372379f9c889ea8d6f6190e4cd45122adb/server/src/agent/a2a/backend-adapter.mjs#L555-L555"
    title: "qwen-audio-agent in-memory active task map"
  - id: stead-1759
    resource: "https://github.com/usestead/stead/issues/1759"
    title: "Authority of a Run started by write chat://"
  - id: stead-1903
    resource: "https://github.com/usestead/stead/issues/1903"
    title: "Chat-to-Chat messaging through write chat://"
  - id: stead-1904
    resource: "https://github.com/usestead/stead/issues/1904"
    title: "Loop bounds between agents in peer harnesses"
  - id: stead-1905
    resource: "https://github.com/usestead/stead/issues/1905"
    title: "Loop bound for chained Chat writes"
---

# A2A peer agents as child Runs

## Summary

A2A 1.0 delegates a task to an opaque remote peer agent over HTTPS and returns status, messages, and artifacts.
It carries the brief, the result, `input-required` questions, cancellation, and continuation by `contextId` natively.
It carries no working directory, model choice, tool calls, approvals, usage, or transcript, because the specification makes opaque execution a guiding principle.
A peer agent never touches a Stead Workspace or Machine, so a coding child on A2A works only on files shipped as Parts or on its own storage.
As a server, Stead can map an A2A context onto a Chat and a task onto a Run, but the writer-mode rule of #1759 has no input, and A2A carries no field for the write chain's count.
Treat A2A as a remote-delegation adapter for non-coding peers, not as a substitute for a coding child.

## Mechanism

This note reads the specification at tag `v1.0.1`, commit `3303592`.
The protocol version on the wire is `1.0`, because patch numbers do not take part in negotiation.
`main` was at `bdd9c9e` on the observation date and was not compared.

- **Discovery.** A server publishes an Agent Card at `/.well-known/agent-card.json`, through a registry, or by direct configuration[^spec-auth].
  The card lists `supportedInterfaces`, `capabilities` (`streaming`, `pushNotifications`, `extensions`, `extendedAgentCard`), `securitySchemes`, `securityRequirements`, and `skills`[^proto-card].
  A skill is descriptive: id, name, description, tags, examples, and media types[^proto-card].
- **Bindings.** Each interface names `JSONRPC`, `GRPC`, or `HTTP+JSON`, a URL, a `protocolVersion`, and an optional opaque `tenant`[^proto-card].
  The client sends `A2A-Version` on every request[^spec-exec-mode].
- **Operations.** `SendMessage`, `SendStreamingMessage`, `GetTask`, `ListTasks`, `CancelTask`, `SubscribeToTask`, four push notification config operations, and `GetExtendedAgentCard`[^proto-service].
- **Session identity.** The server mints the task id, and a client cannot create a task with its own id[^spec-multiturn].
  The server may mint a `contextId`, and it may accept a client value or reject it[^spec-multiturn].
  The client mints `messageId`[^proto-task].
- **Lifecycle.** States are `submitted`, `working`, `input-required`, `auth-required`, `completed`, `failed`, `canceled`, and `rejected`[^proto-task].
  The last four are terminal. `input-required` and `auth-required` are interrupted states[^proto-task].
  A message to a terminal task fails with `UnsupportedOperationError`[^spec-ops].
- **Updates.** A client polls `GetTask`, streams over SSE, or registers a webhook[^spec-delivery].
  Push delivery is at least once, and clients must process notifications idempotently[^spec-push].
- **Opacity.** The specification states that agents collaborate "without needing to share their internal thoughts, plans, or tool implementations"[^spec-intro].

## Contract clauses

| Id  | Clause               | Grade      | Mechanism                                                                                                                                                                                                                                                                             | Source                                       |
| --- | -------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| C1  | Spawn                | not found  | The brief is a `Message` with text, file, or data Parts in `SendMessage`. No field carries a working directory, model, or effort. Free-form `metadata` is an unstandardised carrier that the peer may ignore. Searched spec and proto for directory, model, effort.                   | [^proto-task] [^proto-send-request]          |
| C2  | Event stream         | impossible | Streams carry `TaskStatusUpdateEvent` with an optional status `Message` and `TaskArtifactUpdateEvent` chunks with `append` and `lastChunk`. Reasoning, tool calls, and tool results stay inside the peer by the Opaque Execution principle. Status messages can be lost on reconnect. | [^spec-intro] [^proto-task] [^spec-messages] |
| C3  | Delivery             | emulated   | Agents "MAY accept additional messages" for a non-terminal task. No steer, interrupt, or queue distinction exists, and no step boundary is defined. Interrupt is `CancelTask` plus a new task in the same `contextId`. Queue is host-side: wait for a terminal state, then send.      | [^spec-multiturn] [^spec-ops]                |
| C4  | Resume               | native     | After a host restart, the host keeps task id and `contextId`, calls `GetTask`, then `SubscribeToTask` if the task is not terminal. `SubscribeToTask` fails on a terminal task. Resumable state lives on the peer. Peer-restart behavior is not found.                                 | [^spec-ops] [^spec-delivery]                 |
| C5  | Stop                 | emulated   | Graceful stage is `CancelTask`. It is best effort and can return `TaskNotCancelableError`. No forced stage exists for a process the host does not own. The host can only stop waiting and settle its own Run as `cancelled`. Settlement is the task reaching `canceled`.              | [^spec-ops]                                  |
| C6  | Approvals            | impossible | The host never sees the peer's tool calls and cannot restrict its tool set. `auth-required` lets the peer ask the client, including for "human approval before a destructive action", but the peer chooses when to ask. Nothing fails closed on the host side.                        | [^spec-intro] [^spec-auth]                   |
| C7  | Validated result     | emulated   | Results are Artifacts with Parts, and a Part may be `data` (any JSON value) with a `mediaType`. The schema in the structured-data example is an example in `Part.metadata`, and its reply is a text Part. The host validates the artifact itself.                                     | [^proto-task] [^spec-structured]             |
| C8  | Needs input          | native     | The peer moves the task to `input-required` with a status message. The client answers with the same `taskId` and `contextId`. The state lives on the server, so it survives a host restart. The experimental Structured Input extension attaches a JSON Schema to the request.        | [^spec-multiturn] [^ext-structured-input]    |
| C9  | Revive               | native     | A terminal task rejects messages. Revive is a new task under the same `contextId`, optionally with `referenceTaskIds`. Context retention is a MAY, and agents may expire contexts.                                                                                                    | [^spec-ops] [^spec-multiturn]                |
| C10 | Usage and cost       | not found  | Searched spec and proto for usage, token, cost, and billing. No field exists. A peer could carry it in extension metadata.                                                                                                                                                            | [^proto-task]                                |
| C11 | Model selection      | not found  | Searched spec and proto for model and effort. The nearest choice is a declared skill, which is descriptive.                                                                                                                                                                           | [^proto-card]                                |
| C12 | Fork                 | emulated   | No fork operation exists. The host sends prior history as Parts in a new task, or reads `Task.history` with `historyLength`. History may omit transient messages.                                                                                                                     | [^spec-exec-mode] [^spec-messages]           |
| C13 | Transcript authority | impossible | The agent decides which messages enter `Task.history`, and clients must not rely on persistence. The host can store everything it receives, but the peer keeps its own context under `contextId`.                                                                                     | [^spec-messages] [^spec-multiturn]           |
| C14 | Nested subagents     | impossible | A peer may delegate to its own A2A agents. The only visible chain is a chain of tasks in `auth-required`. No depth field or bound exists in the protocol.                                                                                                                             | [^spec-auth]                                 |
| C15 | Placement            | native     | The peer runs at a remote HTTPS URL over JSON-RPC, gRPC, or HTTP+JSON. It never reaches a Stead Workspace or Machine. Files travel as `raw` or `url` Parts.                                                                                                                           | [^proto-card] [^proto-task] [^spec-auth]     |
| C16 | Host tools           | not found  | Searched for any server-to-client call other than `input-required` and `auth-required`. None exists. Giving the peer an MCP server would be an out-of-band agreement.                                                                                                                 | [^proto-service]                             |
| C17 | Provider auth        | native     | The host authenticates to the peer with a declared scheme: API key, HTTP auth, OAuth 2.0, OpenID Connect, or mutual TLS. The peer's model-provider login is invisible to the host. A multi-user host isolates one peer Credential per owner.                                          | [^spec-auth] [^proto-card]                   |

## Reference harnesses

- **qwen-audio-agent** runs one remote A2A agent behind its `BackendPort`[^qwen-a2a-doc].
  Identity: the Gateway task id "never becomes a remote task identity", and the mapping lives in an in-memory `active` map only while a submission runs[^qwen-a2a-doc][^qwen-a2a-src-active].
  Resume: none across a Gateway restart, because the map is in memory.
  It sends `returnImmediately: true` and polls `GetTask` when the card lacks streaming[^qwen-a2a-doc].
  Each send mints a new random `messageId`, so a retried send cannot be deduplicated by the peer[^qwen-a2a-src].
  Approvals: `INPUT_REQUIRED` and `AUTH_REQUIRED` become a protocol-neutral input request answered on the same remote task, and it "never guesses credentials"[^qwen-a2a-doc].
  Nested subagents and usage: not handled.
- **Gemini CLI** has an A2A remote client under `agents/`, according to the [children-across-forks study](../2026-11-07-agent-execution-substrate/children-across-forks.md). This note did not read that source.
- **In-product messaging, not the protocol.** Traycer's agent-to-agent capabilities, OpenClaw's `tools.agentToAgent` policy and `sessions-send-tool.a2a.ts`, and OpenGrokBot's `a2a.ts` name their internal bot messaging "A2A". None speaks the A2A wire protocol, according to the [Traycer note](../../harnesses/traycer.md) and the [agent-communication study](../2026-11-07-agent-execution-substrate/agent-communication.md).
- **Baro** gives advice only: carry Stead Run identity through any ACP or A2A adapter, and never let a peer mint Chat or Run identity ([Baro note](../../harnesses/baro.md)).
- **Shipyard** has no A2A code in its tree ([Shipyard note](../../harnesses/shipyard.md)).

## Smallest adapter

The minimum to run one bounded child task on a remote A2A peer agent:

1. The operator or owner registers a peer by Agent Card URL. Stead fetches the card, checks `protocolVersion` `1.0`, and stores the card digest.
2. Stead stores the peer Credential per owner and sends it on every request. It sends `tenant` when the chosen interface declares one.
3. The child Run sends one `SendMessage` with `returnImmediately: true`. The brief is a text Part. Input files are `raw` or `url` Parts. `messageId` derives from the child Run id so a retried send carries the same id. A peer need not deduplicate on it, so a retry after a lost response can start a second task. Stead's rule for an unproven outcome applies: the adapter does not retry, and the Run records the outcome as unknown.
4. Stead persists the returned task id and `contextId` on the child Run before it acknowledges the spawn. A peer may answer with a direct `Message` and no task. The child Run then settles on that message, because there is no task to follow. The `contextId` is stored on the child Chat.
5. Stead follows the task with `SubscribeToTask` when the card declares streaming, and with `GetTask` polling otherwise. After a worker crash, it calls `GetTask` first.
6. Each status message and artifact chunk becomes a Run event and a stored part. Tool and reasoning parts stay empty.
7. On `input-required`, the child Run records `needs_input` with the status message. The parent's answer goes to the same `taskId`.
8. On `auth-required`, the child fails closed and surfaces the request to the owner. Stead never forwards its own Credentials in-band.
9. On `completed`, Stead validates the final artifact against the `yield` schema. A failure becomes a new task in the same `contextId` with `referenceTaskIds`, or a failed Run.
10. Stop sends `CancelTask`. If the task does not reach `canceled`, Stead settles its own Run as `cancelled` and stops following the task.
11. Usage records report no tokens for the Reply, and the cost ledger marks the Reply as having unknown usage.

## Stead as an A2A server

The inbound direction exposes a Stead Chat to an outside client.
The outside client sends `SendMessage` to a Stead interface.
Stead then has to answer four questions with the settled `write chat://` decisions[^stead-1759][^stead-1903].

**Who the sender is.**
A2A handles identity "at the protocol layer, not within A2A semantics"[^spec-auth].
The server must authenticate every request and must scope every task operation to the caller's authorization[^spec-auth][^spec-authz-scope].
The sender is therefore whatever Stead user the presented credential resolves to, for example through an external identity.
The protocol has no provenance or sender Run field. The Shared Task extension adds a `message-sender` metadata field, but it is experimental[^ext-collaborative-task].
A sender field in client metadata is sender-controlled and grants no authority.

**Which authority the started Run gets.**

| Rule                                                                       | Inbound A2A mapping                                                                             | Status                                         |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Mode is the lower of writer Run mode and target's last owner-accepted mode | An A2A caller has no writer Run, so one operand is missing.                                     | open                                           |
| Run uses the target Chat's own Workspace and executor                      | Applies unchanged. The target Chat's binding governs.                                           | specified by #1759                             |
| `write chat://` uses standard `write` permission matching                  | No writer tool call exists to match. A new inbound rule would be needed.                        | open                                           |
| A write to an archived Chat is rejected                                    | Applies. The server returns an error or a `rejected` task. Which one is unsettled.              | specified by #1903 (outcome), open (wire form) |
| Owner-only tenant check through RLS                                        | Applies if the credential resolves to the Chat's owner. Cross-owner callers stay out.           | specified by #1759                             |
| Run origin                                                                 | Glossary origins are `owner`, `agent`, schedule, and event. An outside agent fits none exactly. | open                                           |

**How loop bounds apply.**
A2A defines no hop, depth, or turn bound, according to the [loop-bounds research](https://github.com/usestead/stead/issues/1904)[^stead-1904].
The only duplicate check is an optional server-side `messageId` match[^spec-exec-mode].
The chained-write bound is 100 writes per write chain, counted from the owner's last message[^stead-1905].
A hop counter cannot ride in client metadata, because the client controls it.
An inbound A2A message would have to start or join a chain under that rule.
Status: open.

**Task state to Run status.**
The working assumption is one A2A context per Chat and one A2A task per Run. That correspondence is itself open.

| A2A state        | Stead Run status or state            | Status                                                                                      |
| ---------------- | ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `submitted`      | `queued`                             | open                                                                                        |
| `working`        | `running_model`                      | open                                                                                        |
| `working`        | `awaiting_jobs`                      | open: A2A has no substate. A profile extension could put it in status metadata[^ext-topic]. |
| `working`        | `awaiting_quota`                     | open: same as above                                                                         |
| `completed`      | `completed`                          | open                                                                                        |
| `failed`         | `failed`                             | open                                                                                        |
| `failed`         | `expired`                            | open: A2A has no expired state                                                              |
| `canceled`       | `cancelled`                          | open                                                                                        |
| `rejected`       | archived target or admission refusal | open: no Run status exists for a refused write                                              |
| `input-required` | `needs_input`                        | open: `needs_input` is not a Run status                                                     |
| `auth-required`  | no equivalent                        | open: interactive approvals are not shipped                                                 |

Two structural conflicts remain open.
An `input-required` task stays open under one task id, but Stead answers `needs_input` with a new Run in the child Chat. One A2A task would then span several Runs.
A second inbound message to a live task has no mode, while Stead delivers as steer, interrupt, or queue. #1903 steers a write from another Chat when that cannot raise authority, and queues it otherwise. Whether inbound A2A follows that rule is undecided.

## Unverified

- Peer-side behavior after a peer process restart. The specification leaves task retention to the agent.
- Whether real A2A servers accept a repeated `messageId` as a duplicate. Idempotency is a MAY.
- The full specifications of the Structured Input, Media Type Schemas, Elicitation, and Collaborative Task extensions. This note read their README files only, and Elicitation not at all.
- Gemini CLI's A2A remote client. The claim comes from an in-repo study, not from source read here.
- Whether `main` at `bdd9c9e` changed any section cited here after tag `v1.0.1`.
- Whether any harness in the catalog runs an A2A server that drives a coding agent. None was found in the in-repo notes.

[^spec-intro]: [A2A specification v1.0.1 tag: introduction and Opaque Execution principle](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L13-L41)

[^spec-ops]: [A2A core operations: send, stream, get, list, cancel, subscribe](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L147-L312)

[^spec-exec-mode]: [A2A execution mode, history length, service parameters, idempotency](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L438-L496)

[^spec-multiturn]: [A2A asynchronous processing, capability validation, contextId and taskId semantics](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L565-L645)

[^spec-delivery]: [A2A polling, streaming, and push notification delivery](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L646-L705)

[^spec-messages]: [A2A messages, artifacts, and history persistence](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L747-L764)

[^spec-push]: [A2A push notification payload and delivery guarantees](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L842-L889)

[^spec-structured]: [A2A structured data exchange example](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L1753-L1818)

[^spec-auth]: [A2A authentication, in-task authorization, and Agent Card discovery](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L1871-L1981)

[^spec-authz-scope]: [A2A data access and authorization scoping](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/specification.md#L3073-L3102)

[^proto-service]: [A2A service RPCs and HTTP+JSON routes](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/specification/a2a.proto#L19-L140)

[^proto-task]: [A2A SendMessageConfiguration, Task, TaskState, Part, Message, Artifact, update events](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/specification/a2a.proto#L143-L322)

[^proto-card]: [A2A AgentInterface, AgentCard, AgentCapabilities, AgentExtension, AgentSkill](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/specification/a2a.proto#L336-L466)

[^proto-send-request]: [A2A SendMessageRequest with tenant and metadata](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/specification/a2a.proto#L648-L658)

[^ext-topic]: [A2A extension scope, example extensions, and governance](https://github.com/a2aproject/A2A/blob/3303592588e388e62e0f69f701af531d2f4e3991/docs/topics/extensions.md#L18-L67)

[^ext-structured-input]: [Experimental Structured Input extension](https://github.com/a2aproject/experimental-ext-structured-input/blob/ed844541803ad096dc2e12e084a29d761d91b44e/README.md)

[^ext-collaborative-task]: [Experimental Collaborative Task and Shared Task extensions](https://github.com/a2aproject/experimental-ext-collaborative-task/blob/3e03eebf844e2593bc1288929a68e5735e52c58a/README.md)

[^qwen-a2a-doc]: [qwen-audio-agent A2A Backend Adapter reference](https://github.com/QwenAudio/qwen-audio-agent/blob/94d6cd372379f9c889ea8d6f6190e4cd45122adb/docs/reference/a2a-backend-adapter.md)

[^qwen-a2a-src]: [qwen-audio-agent A2A adapter message construction](https://github.com/QwenAudio/qwen-audio-agent/blob/94d6cd372379f9c889ea8d6f6190e4cd45122adb/server/src/agent/a2a/backend-adapter.mjs#L400-L430)

[^qwen-a2a-src-active]: [qwen-audio-agent in-memory active task map](https://github.com/QwenAudio/qwen-audio-agent/blob/94d6cd372379f9c889ea8d6f6190e4cd45122adb/server/src/agent/a2a/backend-adapter.mjs#L555-L555)

[^stead-1759]: [Authority of a Run started by write chat://](https://github.com/usestead/stead/issues/1759)

[^stead-1903]: [Chat-to-Chat messaging through write chat://](https://github.com/usestead/stead/issues/1903)

[^stead-1904]: [Loop bounds between agents in peer harnesses](https://github.com/usestead/stead/issues/1904)

[^stead-1905]: [Loop bound for chained Chat writes](https://github.com/usestead/stead/issues/1905)

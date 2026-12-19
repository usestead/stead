---
type: Research
title: "Stead baseline for peer agents that execute child Runs"
description: "What Stead's shipped code and canonical specs assume about its own model loop executing a Run, and what a peer agent that executes a child Run would plug into or lack."
tags: [runs, subagents, peer-agents, baseline, machines, permissions, usage]
status: draft
observed:
  { date: "2026-12-19", revision: "c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9" }
generated: { by: "claude-code/claude-opus-5-5", at: "2026-12-19" }
sources:
  - id: spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/SPEC.md
    title: "SPEC.md: Stead current architecture"
  - id: vision
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/VISION.md
    title: "VISION.md: Runs are the unit of execution"
  - id: readme
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/README.md
    title: "README.md: what runs today and what is not shipped"
  - id: glossary
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/product/glossary.md
    title: "Stead glossary"
  - id: model-client
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/models/model-client.ts
    title: "ModelClient and ModelStreamInput"
  - id: models-service
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/models/models.service.ts
    title: "ModelsService.createClient"
  - id: runs-worker
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/execution/runs-worker.service.ts
    title: "RunsWorkerService: claim, kind branch, executeTurn"
  - id: run-exec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/run-execution.service.ts
    title: "RunExecutionService.executeRun and RunExecutor"
  - id: call-stream
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/execution/attempt-call-stream.ts
    title: "Attempt call stream: the streamText call site"
  - id: attempt-telemetry
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/execution/attempt-telemetry.ts
    title: "Attempt telemetry: per-request usage receipts"
  - id: turn-telemetry
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/chats/turn-telemetry.ts
    title: "aggregateTurnTelemetry"
  - id: usage-completeness
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/persistence/usage-completeness.ts
    title: "Usage completeness against prompt receipts"
  - id: reply-finalizer
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/run-reply-finalizer.ts
    title: "Run reply finalizer and event-log rebuild"
  - id: context-builder
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/chats/context-builder.ts
    title: "Stored message parts and history replay"
  - id: schema-chats
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/chats.ts
    title: "chats, messages, runs, run_events schema"
  - id: schema-jobs
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/chat-jobs.ts
    title: "chat_jobs schema"
  - id: schema-deliveries
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/chat-deliveries.ts
    title: "chat_deliveries schema"
  - id: schema-receipts
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/system-prompt-receipts.ts
    title: "system_prompt_receipts schema"
  - id: schema-model-context
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/model-context.ts
    title: "Prompt source enum"
  - id: schema-credentials
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/stored-credentials.ts
    title: "stored_credentials schema"
  - id: run-events-repo
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/runs-repository.ts
    title: "RunEventType union"
  - id: event-translator
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/stream-bridge/run-event-translator.ts
    title: "Run event to client stream translator"
  - id: live-messages
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/live/changes/live-messages.ts
    title: "Live channel run event folding"
  - id: admit-call
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/tools/permissions/admit-call.ts
    title: "admitCall and previewCall"
  - id: admit
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/tools/permissions/admit.ts
    title: "decidePermission"
  - id: evaluator
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/tools/permissions/evaluator.ts
    title: "evaluatePermission"
  - id: perm-messages
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/tools/permissions/messages.ts
    title: "Fixed rejection texts"
  - id: tool-calling-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/tool-calling/spec.md
    title: "OpenSpec tool-calling"
  - id: usage-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/run-usage-accounting/spec.md
    title: "OpenSpec run-usage-accounting"
  - id: durable-runs-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/durable-runs/spec.md
    title: "OpenSpec durable-runs"
  - id: steering-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/run-steering/spec.md
    title: "OpenSpec run-steering"
  - id: jobs-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/background-jobs/spec.md
    title: "OpenSpec background-jobs"
  - id: failover-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/model-failover/spec.md
    title: "OpenSpec model-failover"
  - id: roles-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/model-roles/spec.md
    title: "OpenSpec model-roles"
  - id: forks-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/owner-chat-forks/spec.md
    title: "OpenSpec owner-chat-forks"
  - id: codex-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/subscription-access-openai-codex/spec.md
    title: "OpenSpec subscription-access-openai-codex"
  - id: credential-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/credential-store/spec.md
    title: "OpenSpec credential-store"
  - id: daemon-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/machine-daemon/spec.md
    title: "OpenSpec machine-daemon"
  - id: remote-spec
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/remote-machines/spec.md
    title: "OpenSpec remote-machines"
  - id: job-proto
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/packages/machine-protocol/proto/stead/machine/v1/job.proto
    title: "Machine JobService contract"
  - id: mcp-proto
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/packages/machine-protocol/proto/stead/machine/v1/mcp.proto
    title: "Machine McpService contract"
  - id: jobs-crate
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/crates/machine-jobs/src/lib.rs
    title: "Daemon job process spawn"
  - id: mcp-crate
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/crates/machine-mcp/src/lib.rs
    title: "Daemon MCP stdio relay"
  - id: adr-host-tools
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-20-host-tools-run-through-the-machine-daemon.md
    title: "ADR: Host tools run through the Machine daemon"
  - id: adr-every-command
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-24-every-command-is-a-machine-daemon-job.md
    title: "ADR: Every command is a Machine daemon job"
  - id: adr-grpc
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-24-machine-daemon-is-rust-with-grpc-contract.md
    title: "ADR: The Machine daemon is a Rust binary with a gRPC contract"
  - id: adr-capacity
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-24-machines-own-their-capacity-limits.md
    title: "ADR: Machines own their capacity limits"
  - id: adr-base-env
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-20-host-daemon-child-gets-a-base-environment.md
    title: "ADR: The host Machine daemon child gets a base environment"
  - id: adr-claude-login
    resource: https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-20-claude-subscription-uses-a-stead-held-login.md
    title: "ADR: A Claude subscription reaches Stead through a login Stead holds"
  - id: issue-752
    resource: https://github.com/usestead/stead/issues/752
    title: "design(models): verify subscription authentication and execution paths"
  - id: issue-1754
    resource: https://github.com/usestead/stead/issues/1754
    title: "Map: the way to subagents"
  - id: issue-2376
    resource: https://github.com/usestead/stead/issues/2376
    title: "How each peer agent class fits the child Chat and Run contract"
---

# Stead baseline for peer agents that execute child Runs

## Summary

Stead's whole Run path assumes that Stead itself sends each model request and executes each tool call.
The worker builds a `ModelClient` for the Run's catalog model and hands it to `executeRun`, which drives an AI SDK tool loop with Stead's own tools.[^runs-worker][^run-exec]
No interface yields "the next Reply" from an opaque producer, so a peer agent has no seam to plug into without splitting that loop.
Run lifecycle, deliveries, durable waits, job notices, and run-control cancellation are transport-neutral and reusable by a peer adapter.
Usage, the replay-safety fence, the Prompt receipt, and permission admission are keyed to Stead's requests and Stead tool ids, so they do not observe a peer's internal work.
The Machine daemon cannot host a long-lived child with streaming stdin today, and model credentials are installation-scoped only.

## Where a Run executes today

The worker claims a Run and branches on `runs.kind`. A compaction Run goes to `CompactionRunService`, every other Run to `executeTurn` (`runs-worker.service.ts:333`, `:482-497`).[^runs-worker]
`executeTurn` calls `this.models.createClient(pickup.modelId)` before execution starts (`runs-worker.service.ts:488`).
`createClient(modelId)` takes no owner argument and resolves the provider from installation configuration (`models.service.ts:625-646`).[^models-service]
The client goes into `ExecuteRunInput.client` (`run-execution.service.ts:520-537`).[^run-exec]
`executeRun` claims the attempt, settles native recovery, and chains segments through `chainSegments` (`run-execution.service.ts:894-1047`).
Each model call reaches the provider at one line: `client.streamText(...)` in `attempt-call-stream.ts:251`.[^call-stream]

The `ModelClient` interface is the narrowest existing seam (`model-client.ts:373-410`).[^model-client]
Its contract is the AI SDK `StreamTextResult` (`model-client.ts:47-50`).
The caller passes `tools` already filtered by permission, and each tool's `execute` is Stead's event-writing wrapper (`model-client.ts:113-121`).
The caller also passes `maxSteps`, `stopWhenExtra`, and `onStepStart`, which assume Stead controls each step boundary (`model-client.ts:147-175`).
The factory already dispatches on provider type (`openai-codex`, `opencode-go`, wire clients), so a new type is a localized addition.
A peer behind this interface would receive Stead's history and Stead's tool set, not a brief, and would have to report its own tool calls.
`rg providerExecuted apps/api/src` returns no match outside tests, so no persistence path handles tool calls that a provider executed.

The second seam is `RunExecutor`, which the worker types as `Pick<RunExecutionService, 'executeRun' | 'settleTerminalRun'>` (`run-execution.service.ts:730-733`).
Replacing it means replacing reply creation, event writes, delivery transactions, and recovery together.
Neither seam serves "produce the next Reply for this Run". Both serve "one model call with Stead's tools".
To admit a peer, these functions would have to split: the worker's `createClient` before `executeRun`, the `#streamCall` path in `attempt-call-stream.ts`, Stead-side tool execution in `runs/execution/tool-execution.ts`, and per-request receipts in `attempt-telemetry.ts`.

### Stored shapes that assume one model request per step

| Shape              | What it assumes today                                                                                                                                                                                                                                                                       | Peer turn fit                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `messages.parts`   | `json` column of open records (`chats.ts:260`). Text and reasoning parts carry the model `step` (`context-builder.ts:100-121`).                                                                                                                                                             | Fits with new metadata. Text, reasoning, and tool parts are open records. Whether replay accepts tool parts for tools absent from the catalog is unverified. |
| Reasoning replay   | Replays reasoning only when the reply's `usage.modelId` equals the request's model (`context-builder.ts:829`).                                                                                                                                                                              | Fits. A peer reply under another model id never replays reasoning to a Stead model.                                                                          |
| Run events         | `RunEventType` is a closed TypeScript union (`runs-repository.ts:567-610`).[^run-events-repo] `run_events.event_type` is free `text` (`chats.ts:529`). Translators ignore unknown types (`run-event-translator.ts:134-135`,[^event-translator] `live-messages.ts:173-184`[^live-messages]). | Fits with new kinds. `model.requested` and `model.completed` would not describe peer-internal requests.                                                      |
| Reply rebuild      | A dispatched reply is rebuilt only when the log has a `model.requested` (`run-reply-finalizer.ts:362-372`).                                                                                                                                                                                 | Does not fit as is. A peer segment that writes no `model.requested` gets no rebuilt reply.                                                                   |
| Segment            | One reply served by one model (glossary).[^glossary]                                                                                                                                                                                                                                        | Fits if the whole peer turn is one segment under one catalog model id.                                                                                       |
| Attempt            | A worker claim or a segment started within it. `active_attempt_id` fences writes (`chats.ts:449-451`).                                                                                                                                                                                      | Fits as is.                                                                                                                                                  |
| Step and step cap  | One model request with its tool calls. Steps count per segment (glossary).                                                                                                                                                                                                                  | Does not fit. Stead cannot count or cap steps it does not run.                                                                                               |
| Usage              | Sums per-request receipts under one `modelId`, one `billing`, and one price (`attempt-telemetry.ts:26`, `:53-79`,[^attempt-telemetry] `turn-telemetry.ts:286-320`[^turn-telemetry]).                                                                                                        | Fits with new fields only if the peer reports per-request counts. A peer that uses several models in one turn does not fit one `modelId`.                    |
| Usage completeness | Reads Prompt receipts per attempt to decide `complete` (`usage-completeness.ts:113-136`).[^usage-completeness]                                                                                                                                                                              | Does not fit as is without a receipt per peer attempt.                                                                                                       |
| Prompt receipt     | One row per attempt with a NOT NULL `system_prompt` (`system-prompt-receipts.ts:21-40`).[^schema-receipts] `source` is `project_default` or `model_override` (`model-context.ts:18-21`).[^schema-model-context]                                                                             | Does not fit. Stead does not render the peer's system prompt.                                                                                                |
| `runs.model_id`    | NOT NULL opaque catalog id captured at enqueue (`chats.ts:391`).                                                                                                                                                                                                                            | Fits only if each peer is a catalog model entry.                                                                                                             |

## Contract clauses

| Id  | Clause               | Reusable today                                                                                                                                                                                   | Missing                                                                                                                                                                                                          | Source                                                                            |
| --- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| C1  | Spawn                | A send carries a selector, effort, and permission mode. A Chat binds a Workspace root and executor (`chats.ts:147-157`). `run_origin` already holds `agent` (`chats.ts:346`).                    | No spawn tool and no lineage column on `chats` or `runs`. No writer sets origin `agent`.                                                                                                                         | `model-failover/spec.md:10-25`,[^failover-spec] `chats.ts:371-470`[^schema-chats] |
| C2  | Event stream         | Append-only `run_events` replayed as AG-UI over SSE. `stead.*` `CUSTOM` events carry what AG-UI lacks.                                                                                           | No event kind for a peer's own requests or its tool calls. The reply rebuild keys on `model.requested`.                                                                                                          | SPEC §9.4,[^spec] `run-reply-finalizer.ts:362-372`[^reply-finalizer]              |
| C3  | Delivery             | `chat_deliveries` holds steer, interrupt, queue, and notice items (`chat-deliveries.ts:21-28`).[^schema-deliveries] Queue promotion happens in the terminal transaction.                         | Steer runs through `stopWhenExtra` after a step's tool calls settle. Interrupt aborts the in-flight call. Both need step-level control that a peer exposes or not.                                               | SPEC §9.5,[^spec] `run-steering/spec.md:175`, `:495`[^steering-spec]              |
| C4  | Resume               | A Run in `awaiting_jobs` survives every worker crash (`durable-runs/spec.md:616-637`). A retry restarts the current segment from its first step.                                                 | Resumable peer state lives outside Stead. No column records a peer session id. The `outcome_unknown` fence fires only on a recorded `native.attempt` or MCP dispatch, so a redelivered peer segment would rerun. | `tool-calling/spec.md:1275-1300`[^tool-calling-spec]                              |
| C5  | Stop                 | Cancellation sets `cancel_requested_at` and sends `NOTIFY` on `stead_run_control`. Each tool declares an interrupt fate (`types.ts:475`). `CancelJob` kills a process group and proves it ended. | No two-stage Run Stop. Bash alone has a bounded grace (`BASH_SETTLEMENT_GRACE_MS = 750`).                                                                                                                        | SPEC §9.6,[^spec] `job.proto:31-33`[^job-proto]                                   |
| C6  | Approvals            | `evaluatePermission(policy, {toolId, args})` is a pure function (`evaluator.ts:31-42`). `previewCall` decides without executing (`admit-call.ts:405-426`).                                       | Groups key on exact Stead tool ids, and an unknown id rejects as `no_allow`. No interactive approval ships, and `waiting_for_approval` has no writer.                                                            | SPEC §7.5[^spec]                                                                  |
| C7  | Validated result     | Tool input validation against Zod or JSON Schema. `ModelClient.generateObject` for schema-bound side calls (`model-client.ts:400-410`).                                                          | No `yield` tool. `rg "needs_input\|'yield'"` over `apps/api/src` finds nothing.                                                                                                                                  | [^issue-1754]                                                                     |
| C8  | Needs input          | The `awaiting` jsonb union and `awaiting_jobs` release the worker and keep single-flight (`chats.ts:48-72`).                                                                                     | No `needs_input` and no `ask` tool. ROADMAP B6 (#778) owns it.                                                                                                                                                   | `durable-runs/spec.md:616-708`[^durable-runs-spec]                                |
| C9  | Revive               | A send to an idle Chat starts a Run. A job notice starts a Run on an idle Chat.                                                                                                                  | No `write` handler for `chat://`. Only `tools/chat-read.ts` serves the scheme. The map lists Chat-to-Chat messaging as open.                                                                                     | `background-jobs/spec.md:459`,[^jobs-spec] [^issue-1754]                          |
| C10 | Usage and cost       | `messages.usage` with `billing`, `complete`, and per-request `costUsd`.                                                                                                                          | No ledger table. Chat deletion cascades `messages.usage` (`chats.ts:235-237`). Peer usage that is per turn or multi-model has no shape.                                                                          | `run-usage-accounting/spec.md:9-160`[^usage-spec]                                 |
| C11 | Model selection      | Selector per send, role candidates, an in-Run model switch that opens a segment (`model.switched`).                                                                                              | Failover acts on Stead's own request failures. A peer's internal requests are invisible to the failure classifier.                                                                                               | `model-roles/spec.md:337`[^roles-spec]                                            |
| C12 | Fork                 | Owner forks copy a durable prefix literally, with selection and Workspace binding.                                                                                                               | A fork copies no Run, event, or job state. Nothing copies peer-side session state. Fork-mode spawn is not specified.                                                                                             | `owner-chat-forks/spec.md:9-113`[^forks-spec]                                     |
| C13 | Transcript authority | `messages.parts` in Postgres. Every terminal path finalizes the reply in its own transaction.                                                                                                    | No control over a peer's own transcript store.                                                                                                                                                                   | SPEC §9.3,[^spec] [^context-builder]                                              |
| C14 | Nested subagents     | None.                                                                                                                                                                                            | No child lineage at any depth. VISION leaves nesting open.                                                                                                                                                       | [^vision]                                                                         |
| C15 | Placement            | File and shell tools run on a Machine through its daemon. The worker keeps execution authority and attaches over local stdio or SSH.                                                             | No daemon call starts a long-lived child with streaming stdin.                                                                                                                                                   | SPEC §9.5,[^spec] [^adr-host-tools]                                               |
| C16 | Host tools           | Stead consumes operator and Workspace MCP servers.                                                                                                                                               | No MCP server or client-side method surface that exposes Stead tools to another agent. `rg McpServer apps/api/src` finds only config loading and the daemon wire.                                                | SPEC §13[^spec]                                                                   |
| C17 | Provider auth        | Installation Credentials in one encrypted store, refreshed by Stead.                                                                                                                             | No owner model Credential. User BYOK is not shipped. The Codex provider must not fall back to a provider-owned executor.                                                                                         | `subscription-access-openai-codex/spec.md:9-13`,[^codex-spec] [^readme]           |

## Decisions that are expensive to change

The test for each item is whether rows written before a field existed can later get a truthful constant.
If they can, the field is cheap to add later. Nothing below needs to exist in the first migration of the subagent work.
Three items need their field before the first peer row is written.

| Item                           | Current shape                                                                                                                                                                 | Peer need                                                                       | When it must exist                                                                                                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Child lineage                  | No parent column. `source_run_id` is follow-up only, with a same-owner composite FK (`chats.ts:465`, `:481-485`).                                                             | Spawning Chat, Run, and tool call on the child.                                 | Before the first child row. A child written without lineage cannot be backfilled truthfully.                                                                                     |
| Peer identity on a Run         | `runs.model_id` NOT NULL catalog id. `runs_kind_check` admits `turn` and `compaction` (`chats.ts:363`).                                                                       | Which executor served the Run: Stead's loop or a named peer.                    | Before the first peer Run. A model id alone does not say whether Stead ran the loop.                                                                                             |
| Peer session id                | No column.                                                                                                                                                                    | The peer's resumable session handle, bound to the child Chat.                   | Cheap later. No earlier Run has one.                                                                                                                                             |
| Background job of kind `agent` | `chat_jobs.kind` is free `text`. `machine_name`, `daemon_instance_id`, and `daemon_job_id` are NOT NULL, and the daemon pair is unique (`chat-jobs.ts:58-120`).[^schema-jobs] | A child that is not a daemon process has no daemon binding.                     | Cheap later. Relaxing NOT NULL is additive, and earlier `bash` rows keep their values.                                                                                           |
| Run status                     | `run_status` is a pgEnum with `awaiting_jobs` and `awaiting_quota` (`chats.ts:317-334`). `awaiting` is jsonb.                                                                 | A wait on a child or on an owner answer.                                        | Cheap later. An added enum value and a new `awaiting.kind` leave old rows valid.                                                                                                 |
| Run events                     | `event_type` is free text. Readers ignore unknown kinds.                                                                                                                      | Peer tool calls, peer requests, peer questions.                                 | Before the first peer Run that writes one. Stored payloads are never rewritten, so the payload shape is fixed at the first write.                                                |
| Cost ledger rows               | No table. Usage lives on `messages.usage` and cascades with the Chat.                                                                                                         | Per-Reply rows that survive Chat deletion, with peer-reported cost and billing. | Before the first peer usage row. `run-usage-accounting` forbids recomputing historical usage, so a missing attribution field stays missing (`run-usage-accounting/spec.md:438`). |

## Placement and credentials

The Machine daemon runs every command as a job: `bash -c command` with output recorded to files and read by offset (`job.proto:8-15`, `:88-98`).[^job-proto][^adr-every-command]
The job's stdin is `Stdio::null()` (`crates/machine-jobs/src/lib.rs:510`).[^jobs-crate]
`CreateJobRequest` has no stdin field and no stream from the installation to the process.
A job outlives its connection, and the daemon reports it on `WatchJobs` (`job.proto:22-26`).[^adr-grpc]
Each Machine sets its own running-job limit, 32 by default.[^adr-capacity]
So a daemon job can host a peer CLI that takes its brief as an argument and writes output, but not one that needs bidirectional stdio.

`McpService.OpenSession` is the only bidirectional child relay (`mcp.proto:7-15`).[^mcp-proto]
The relay forwards any JSON-RPC 2.0 object as one line to the child's stdin (`machine-mcp/src/lib.rs:727-743`, `:761-776`).[^mcp-crate]
It starts only servers declared in `.mcp.json` or `.stead/mcp.json` under a root (`machine-mcp/src/lib.rs:208-209`).
Closing the stream kills the process group (`machine-mcp/src/lib.rs:754-757`), and `start_child` sets `kill_on_drop(true)` (`:784-796`).
A peer session on this relay dies with the worker's connection, so it cannot survive a worker crash.
For an ACP agent or `codex app-server`, the daemon lacks a job kind with streaming stdin that survives a disconnect and can be reattached.

The daemon serves one OS account, and installations on one box use separate accounts (`machine-daemon/spec.md:108-116`).[^daemon-spec]
The host daemon child receives `HOME` in its base environment and nothing else from the worker (ADR lines 7-12).[^adr-base-env]
A Machine gives no isolation between owners for files and processes (`remote-machines/spec.md:479-495`).[^remote-spec]
A peer CLI started there would therefore read the login directory under that account's `HOME`, such as `CODEX_HOME` or `~/.claude`.
Every owner whose child runs on that Machine would share that one login and its session files.
`CreateJobRequest.env` adds variables per job (`job.proto:93-94`), which is the only per-job hook for a separate login directory.

Model credentials reach a request at installation scope.
`createClient(modelId)` reads `configuredCredentials` and the store resolver without an owner (`models.service.ts:625-646`).[^models-service]
The per-owner BYOK seam has no caller (`models.service.ts:603`).
`stored_credentials` declares one policy, `stored_credentials_system`, which admits only rows with a null owner under the system marker (`stored-credentials.ts:131-135`).[^schema-credentials]
Owner rows exist in the schema only for MCP grants (`stored-credentials.ts:63-68`).
An owner transaction sees no installation Credential (`credential-store/spec.md:88-100`).[^credential-spec]
The Codex provider sends the stored token to the Codex Responses endpoint itself and must not fall back to a provider-owned executor (`subscription-access-openai-codex/spec.md:9-13`).[^codex-spec]
The Claude ADR chose a Stead-held login and recorded "run the unmodified Claude Code binary" as a rejected option.[^adr-claude-login]
Issue #2376 asks how each peer class fits the child contract.[^issue-2376]
Issue #752 still asks for the comparison of Stead-native inference with a provider-owned peer executor.[^issue-752]

### Permissions per call

The runner admits each call through `admitCall` (`tools/runner.ts:58`).[^admit-call]
`admitCall` applies the `read-only` ceiling, the tool's destination resolution, its policy-free refusal, and then policy evaluation (`admit-call.ts:366-400`).
`decidePermission` answers `bypass` with a synthetic allow and evaluates the policy otherwise (`admit.ts:35-61`).[^admit]
The decision is stored on the `tool.completed` payload as `permission` (`run-execution.service.ts:693-703`).[^run-exec]
`evaluatePermission` needs only a compiled policy, a tool id, and arguments (`evaluator.ts:31-42`).[^evaluator]
A peer's request could reach it only after translation into a Stead tool id and argument shape.
`admitCall` additionally needs a registered `Tool` and a `ToolContext`.
A rejection is a non-fatal tool observation whose fixed text says "In-run approval is unavailable" (`messages.ts:14-18`).[^perm-messages]
No path holds a call while the owner decides. SPEC §7.5 states that an interactive approval workflow does not ship.[^spec]

## Unverified

- Whether context replay accepts a stored tool part whose tool name is absent from the attempt's catalog. `context-builder.ts` maps tool-call ids per request, but no test of a foreign tool name was read.
- Whether `RunExecutionService` uses `client.generateObject` or other client members on a turn path, beyond `streamText` and telemetry fields.
- How each peer CLI stores its sessions and tokens under `HOME`. That belongs to the peer-class studies, not this file.
- Whether an owner-scoped RLS policy for owner MCP grant rows exists in a migration rather than in the Drizzle schema.
- The owner MCP OAuth and Chat-to-Chat messaging proposals on `master` were not read.
- Lint, link checks, and formatting were not run on this file.

[^spec]: [SPEC.md: Stead current architecture](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/SPEC.md)

[^vision]: [VISION.md: Runs are the unit of execution](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/VISION.md)

[^readme]: [README.md: what runs today and what is not shipped](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/README.md)

[^glossary]: [Stead glossary](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/product/glossary.md)

[^model-client]: [ModelClient and ModelStreamInput](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/models/model-client.ts)

[^models-service]: [ModelsService.createClient](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/models/models.service.ts)

[^runs-worker]: [RunsWorkerService: claim, kind branch, executeTurn](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/execution/runs-worker.service.ts)

[^run-exec]: [RunExecutionService.executeRun and RunExecutor](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/run-execution.service.ts)

[^call-stream]: [Attempt call stream: the streamText call site](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/execution/attempt-call-stream.ts)

[^attempt-telemetry]: [Attempt telemetry: per-request usage receipts](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/execution/attempt-telemetry.ts)

[^turn-telemetry]: [aggregateTurnTelemetry](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/chats/turn-telemetry.ts)

[^usage-completeness]: [Usage completeness against prompt receipts](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/persistence/usage-completeness.ts)

[^reply-finalizer]: [Run reply finalizer and event-log rebuild](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/run-reply-finalizer.ts)

[^context-builder]: [Stored message parts and history replay](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/chats/context-builder.ts)

[^schema-chats]: [chats, messages, runs, run_events schema](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/chats.ts)

[^schema-jobs]: [chat_jobs schema](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/chat-jobs.ts)

[^schema-deliveries]: [chat_deliveries schema](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/chat-deliveries.ts)

[^schema-receipts]: [system_prompt_receipts schema](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/system-prompt-receipts.ts)

[^schema-model-context]: [Prompt source enum](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/model-context.ts)

[^schema-credentials]: [stored_credentials schema](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/db/schema/stored-credentials.ts)

[^run-events-repo]: [RunEventType union](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/runs-repository.ts)

[^event-translator]: [Run event to client stream translator](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/runs/stream-bridge/run-event-translator.ts)

[^live-messages]: [Live channel run event folding](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/live/changes/live-messages.ts)

[^admit-call]: [admitCall and previewCall](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/tools/permissions/admit-call.ts)

[^admit]: [decidePermission](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/tools/permissions/admit.ts)

[^evaluator]: [evaluatePermission](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/tools/permissions/evaluator.ts)

[^perm-messages]: [Fixed rejection texts](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/apps/api/src/tools/permissions/messages.ts)

[^tool-calling-spec]: [OpenSpec tool-calling](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/tool-calling/spec.md)

[^usage-spec]: [OpenSpec run-usage-accounting](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/run-usage-accounting/spec.md)

[^durable-runs-spec]: [OpenSpec durable-runs](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/durable-runs/spec.md)

[^steering-spec]: [OpenSpec run-steering](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/run-steering/spec.md)

[^jobs-spec]: [OpenSpec background-jobs](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/background-jobs/spec.md)

[^failover-spec]: [OpenSpec model-failover](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/model-failover/spec.md)

[^roles-spec]: [OpenSpec model-roles](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/model-roles/spec.md)

[^forks-spec]: [OpenSpec owner-chat-forks](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/owner-chat-forks/spec.md)

[^codex-spec]: [OpenSpec subscription-access-openai-codex](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/subscription-access-openai-codex/spec.md)

[^credential-spec]: [OpenSpec credential-store](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/credential-store/spec.md)

[^daemon-spec]: [OpenSpec machine-daemon](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/machine-daemon/spec.md)

[^remote-spec]: [OpenSpec remote-machines](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/openspec/specs/remote-machines/spec.md)

[^job-proto]: [Machine JobService contract](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/packages/machine-protocol/proto/stead/machine/v1/job.proto)

[^mcp-proto]: [Machine McpService contract](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/packages/machine-protocol/proto/stead/machine/v1/mcp.proto)

[^jobs-crate]: [Daemon job process spawn](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/crates/machine-jobs/src/lib.rs)

[^mcp-crate]: [Daemon MCP stdio relay](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/crates/machine-mcp/src/lib.rs)

[^adr-host-tools]: [ADR: Host tools run through the Machine daemon](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-20-host-tools-run-through-the-machine-daemon.md)

[^adr-every-command]: [ADR: Every command is a Machine daemon job](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-24-every-command-is-a-machine-daemon-job.md)

[^adr-grpc]: [ADR: The Machine daemon is a Rust binary with a gRPC contract](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-24-machine-daemon-is-rust-with-grpc-contract.md)

[^adr-capacity]: [ADR: Machines own their capacity limits](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-24-machines-own-their-capacity-limits.md)

[^adr-base-env]: [ADR: The host Machine daemon child gets a base environment](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-20-host-daemon-child-gets-a-base-environment.md)

[^adr-claude-login]: [ADR: A Claude subscription reaches Stead through a login Stead holds](https://github.com/usestead/stead/blob/c6ac00e0ad7419943545ef9a6d3ad7d3d42022c9/docs/adr/2026-11-20-claude-subscription-uses-a-stead-held-login.md)

[^issue-752]: [design(models): verify subscription authentication and execution paths](https://github.com/usestead/stead/issues/752)

[^issue-1754]: [Map: the way to subagents](https://github.com/usestead/stead/issues/1754)

[^issue-2376]: [How each peer agent class fits the child Chat and Run contract](https://github.com/usestead/stead/issues/2376)

---
type: Reference
title: "OpenAgents"
description: "OpenAgents pairs an Effect-based coding engine with desktop and terminal clients, a web control plane, and explicit local/cloud handoff."
resource: "https://github.com/OpenAgentsInc/openagents/tree/00ea5271accc63231202fd52e87ec2702354129c"
tags: [harness, execution-placement, handoff, recovery, acp]
status: draft
observed:
  date: "2026-12-20"
  revision: "00ea5271accc63231202fd52e87ec2702354129c"
sources:
  - id: map
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/docs/REPO-MAP.md"
    title: "Repository map and client/runtime boundaries"
  - id: desktop
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/desktop/src/main/desktop.ts#L187-L207"
    title: "Electron construction of the agent engine"
  - id: facade
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/packages/agent/src/OpenAgentsEngine.ts"
    title: "Desktop-facing agent engine facade"
  - id: desktop-readme
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/desktop/README.md"
    title: "Desktop documentation with an older backend description"
  - id: engine
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/packages/agent/src/psionic-engine/index.ts"
    title: "PsionicEngine service and replaceable layers"
  - id: cli
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/psionic-code/README.md"
    title: "Psionic Code terminal, headless, resume, and ACP entry points"
  - id: bridge
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/desktop/src/main/localCloudHandoff.ts"
    title: "Explicit promotion and local hydration"
  - id: bridge-tests
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/desktop/src/main/localCloudHandoff.test.ts"
    title: "Handoff admission, selective transfer, and SQLite persistence test cases"
  - id: web
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/web/README.md"
    title: "Self-hostable web control plane and sandbox runtime"
  - id: isolation
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/web/src/sandbox/session-isolation.ts"
    title: "Per-session Linux user isolation in the Sandbox Bridge"
  - id: recovery
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/web/src/sandbox/bridge-turn-recovery.ts"
    title: "Claimed turn recovery and workspace checkpoint restoration"
  - id: license
    resource: "https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/LICENSE"
    title: "MITNC-1.0 terms"
---

# OpenAgents

[OpenAgents](https://github.com/OpenAgentsInc/openagents/tree/main) is a coding
workspace and agent harness. Its Electron desktop and Psionic Code terminal
client sit alongside a self-hostable web control plane. This reference covers
the pinned source and upstream test cases. It does not record an installation,
a deployed service inspection, a test run, or a benchmark.[^map][^desktop][^cli][^web]

## Engine and execution placement

The repository map identifies `PsionicEngine` as the current desktop
engine. Electron constructs `OpenAgentsEngine`, a facade backed by the
in-repo `PsionicEngine` service. The desktop README still describes an
embedded OpenCode v2 backend. Treat that description as stale for the pinned
tree, not proof that the current desktop runs [OpenCode v2](./opencode-v2.md).
The engine exposes replaceable services for inference, telemetry, remote
bridging, hooks, and permissions.[^map][^desktop][^facade][^desktop-readme][^engine]

Psionic Code documents interactive use, headless NDJSON, session resume,
and an ACP server. Its local and cloud **model** choices describe where
inference runs. They do not by themselves say where a shell command runs.
The web control plane has a separate Sandbox Bridge and Docker image.
The bridge source assigns sessions unprivileged Linux users inside the
sandbox runtime. That is not evidence of one VM per session or of the
production service using every checked-in isolation control.[^cli][^web][^isolation]

## Handoff and recovery

The desktop bridge previews which messages and optional context will
be sent to the cloud. Promotion checks confirmation, authentication,
offline mode, and the spend cap before issuing the request. It stores a
mapping from the local thread to the cloud conversation after decoding
the receipt. The reverse path can import a supplied bundle into SQLite
without fetching it. The upstream tests exercise admission and persistence
on reopen. This transfers selected state; it does not migrate a running
process, its open tools, or its pending approvals.[^bridge][^bridge-tests]

Cloud turn recovery is a different path. The Sandbox Bridge claims a
recoverable turn through the control plane, restores a workspace checkpoint
when available, and submits a continuation prompt informed by earlier
events. The claim and retry limit coordinate recovery attempts. They do not
prove that interrupted tool side effects happen exactly once.[^recovery]

## Stead fit

Use [OMP](./oh-my-pi.md) for tool contracts and [OpenClaw](./openclaw.md) for
channel and session behavior. OpenAgents is a targeted reference for the
boundary between transferring conversation context and recovering execution.
[Linear](./linear.md) is a useful comparison for choosing an execution host;
OpenAgents gives source-level evidence for what crosses the handoff.

Keep the Chat identity separate from the Run attempt. Preview the selected
context before a transfer, record its destination and receipt, then admit
the new execution under its own permissions and budget. An initial Stead
evaluation could transfer a synthetic Chat and stop the source executor
between attempts. Check that the successor gets only the approved context,
that duplicate requests do not start a second Run, and that pending
approvals and prior tool side effects are not replayed.

The upstream license is MITNC-1.0, with exclusions beyond standard MIT.
Use this as architectural prior art, not as a drop-in MIT dependency.[^license]

[^map]: [Repository map and client/runtime boundaries](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/docs/REPO-MAP.md).

[^desktop]: [Electron construction of the agent engine](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/desktop/src/main/desktop.ts#L187-L207).

[^facade]: [Desktop-facing agent engine facade](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/packages/agent/src/OpenAgentsEngine.ts).

[^desktop-readme]: [Desktop documentation with an older backend description](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/desktop/README.md).

[^engine]: [PsionicEngine service and replaceable layers](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/packages/agent/src/psionic-engine/index.ts).

[^cli]: [Psionic Code terminal, headless, resume, and ACP entry points](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/psionic-code/README.md).

[^bridge]: [Explicit promotion and local hydration](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/desktop/src/main/localCloudHandoff.ts).

[^bridge-tests]: [Handoff admission, selective transfer, and SQLite persistence test cases](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/desktop/src/main/localCloudHandoff.test.ts).

[^web]: [Self-hostable web control plane and sandbox runtime](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/web/README.md).

[^isolation]: [Per-session Linux user isolation in the Sandbox Bridge](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/web/src/sandbox/session-isolation.ts).

[^recovery]: [Claimed turn recovery and workspace checkpoint restoration](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/apps/web/src/sandbox/bridge-turn-recovery.ts).

[^license]: [MITNC-1.0 terms](https://github.com/OpenAgentsInc/openagents/blob/00ea5271accc63231202fd52e87ec2702354129c/LICENSE).

---
type: Reference
title: "Linear"
description: "Workbench routes coding sessions to connected devices or managed sandboxes, and Linear Code and Reviews link development and review evidence to the session."
resource: "https://linear.app/workbench"
tags: [harness, sessions, coding-agents, execution-placement, review, linear]
status: draft
observed:
  date: "2026-12-19"
sources:
  - id: workbench
    resource: "https://linear.app/workbench"
    title: "Workbench product overview"
  - id: workbench-docs
    resource: "https://linear.app/docs/workbench"
    title: "Workbench session controls and local execution setup"
  - id: code
    resource: "https://linear.app/code"
    title: "Linear Code product overview"
  - id: code-docs
    resource: "https://linear.app/docs/linear-cloud-coding-agent"
    title: "Linear Code execution environments, previews, and billing"
  - id: reviews
    resource: "https://linear.app/reviews"
    title: "Reviews product overview and reported benchmark"
  - id: reviews-docs
    resource: "https://linear.app/docs/reviews"
    title: "Review workspace and GitHub permissions"
  - id: review-agent
    resource: "https://linear.app/docs/review-agent"
    title: "Review Agent criteria, findings, and approval policies"
  - id: agent-api
    resource: "https://linear.app/developers/agent-interaction"
    title: "External agent events and activities"
  - id: signals
    resource: "https://linear.app/developers/agent-signals"
    title: "External agent control signals"
---

# Linear

Linear exposes three related parts of a coding harness. Workbench starts and
steers sessions. Linear Code runs the native cloud coding agent. Reviews
displays the diff, checks, and human or agent review associated with a PR.
This entry describes the public contracts, not the implementation of
Linear's scheduler, runner, or model loop. No Linear account or runtime was
used.[^workbench][^code][^reviews]

## Session identity and the turn boundary

Workbench can start ordinary Chat or Code work. The user can attach issues,
projects, files, or available MCP connectors. Workbench groups work by
project and surfaces chats that need input. A user can reopen or snooze a
chat without restarting the task. Linear advertises continuity across
desktop, web, and mobile. Its public docs do not specify transcript storage,
replay cursors, or process recovery when a device disconnects.[^workbench][^workbench-docs]

The external agent API exposes a separate, observable contract. A mention or
delegation can produce a `created` event for a new Agent Session. A reply
produces a `prompted` event on the existing session. The latter carries the
user's message in `agentActivity.body`. The app can read structured issue
fields or use the rendered `promptContext`. The receiver has five seconds
to respond to the webhook. For a newly created session, Linear expects an
activity or updated external URL within ten seconds. These are ingress and
presence deadlines, not a deadline to complete the work.[^agent-api]

The app publishes activities for progress, responses, errors, or requests for
input. Linear also documents a `stop` signal on an incoming prompt activity.
The app is expected to stop its work and then report the stop. This says what
the external app should do. It does not show how the native agent interrupts
a running shell command or reconciles a write already in flight.[^agent-api][^signals]

The product page advertises third-party cloud agents. The external agent
event contract does not establish that an integration can supply Workbench's
native terminal, previews, or device list. Do not equate Agent Sessions or
MCP connectors with an ACP or A2A executor transport.[^workbench][^agent-api]

## Device and sandbox placement

| Execution path         | Documented selector                                                   | Runtime and credentials                                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Local Code             | Select Local, a connected device, a repository, and the coding agent. | Codex or Claude Code runs on the selected computer. The user signs in to the coding agent on that computer and registers a folder. The existing subscription covers local coding.[^workbench-docs]           |
| Native cloud Code      | Select a coding environment and a model allowed by the workspace.     | Linear runs an isolated cloud environment. A workspace can set model and region policy. A provider connection moves model billing to the provider, but cloud runtime still draws Linear credits.[^code-docs] |
| External Agent Session | Mention or delegate to the installed app.                             | The app handles the events and chooses its own execution. The event API does not specify a sandbox or checkout.[^agent-api]                                                                                  |

Cloud environments have one primary repository. A repository can belong to
only one active environment. An environment can specify preparation commands,
configuration files relative to the environment home, and CPU and memory.
Refreshing creates an updated snapshot for future work without updating a
running sandbox. The docs do not identify the sandbox provider, lease
protocol, cache keys, or the boundary between their setup and execution
processes.[^code-docs]

## Tools, authority, and verification

Linear Code documents file reads and edits, dependency installation, test
execution, commits, pushes, and PR creation. The user can steer the work
while inspecting a live diff, or open a terminal in the cloud environment.
The docs do not identify the model-to-tool protocol, the canonical tool event
schema, or how the model routes between underlying executors.[^code][^code-docs]

Cloud Code requires GitHub code access at the workspace integration and a
linked personal GitHub account. Publishing requires repository write access.
Ordinary environment variables are visible to the agent. Linear says secret
variables are hidden from the agent by default, but are visible to people who
can run sessions in that environment. That default is not an isolation
boundary between such users.[^code-docs]

With a development server configured, the user can preview the result before
there is a PR. The environment specifies the command, working directory,
preview port, and any extra ports that need to be exposed. Browser
verification can leave screenshots or recordings. The documentation does not
show that the preview or artifact is automatically pinned to an immutable
Git revision. It uses the setup, data, and credentials of the environment,
and keeping a preview or terminal active contributes to runtime usage.[^code-docs]

## Review and handoff

The Reviews interface can show a linked PR without code access. Viewing
code and acting on it require the relevant integration and account setup.
The Review Agent is separate. Its docs describe private repositories only,
so the public Stead repository is not a documented target for the agent.
It can use product context, published guidance in `REVIEW.md`, and configured
criteria. Custom criteria are part of the Deep tier. Findings can be
dismissed, acknowledged, or handed to Code in a coding conversation.
Observe mode previews which PRs an approval policy would approve without
submitting those approvals.[^reviews-docs][^review-agent]

Linear reports 3,913 merged customer PRs, 85% unique findings against the
agents it compared, 97% findings confirmed valid, and 72% fixed before merge.
These are Linear's reported results, not an independent harness benchmark.
The published figures do not give recall, isolate the effect of retrieved
product context, or cover unmerged PRs.[^reviews]

## Stead fit

Start with [OMP](./oh-my-pi.md) for a source-level tool-loop reference and
[OpenClaw](./openclaw.md) for session and tool routing. Read
[Delta](./delta.md) for a comparable desktop and cloud split with a documented
recording interface. Linear is the stronger comparison for connecting a
coding session to an issue and a review finding. None of its public docs
replace Stead's execution and authorization contracts.

- **An external session is a reference.** Keep Stead's
  [Chat and Run lifecycle](../../../SPEC.md#9-chats-and-durable-runs)
  authoritative. If Stead adds a Linear adapter, deduplicate inbound
  deliveries against a durable external session mapping before scheduling
  work. Map a stop into the existing cancellation path. Report the actual
  result without replaying an action with an unknown outcome.
- **Placement is not identity.** Map local devices to registered
  [Machines](../../product/operator/machines.md) and checkouts to
  [Workspaces](../../product/reference/tools/enter-workspace.md). The
  [Workspace Git state contract](../../../openspec/specs/workspace-git-state/spec.md)
  can supply observed state. Keep the chosen executor, permissions, and
  revision in the Run evidence. Do not treat a Machine as a disposable
  sandbox or a provider subscription as an API entitlement.
- **The handoff needs revision-specific evidence.** Link the accepted
  requirement, base and head, check result, and artifact to the Run. Mark
  evidence from a previous head as stale for the current review. Use the
  [PR monitor](../../../openspec/specs/github-pull-request-monitoring/spec.md)
  for change signals, not authorization or review judgment. Keep GitHub
  authoritative for the PR, checks, review dispositions, and merges.

Useful probes are a duplicate session event, a follow-up during active
execution, a stop during an in-flight action, and a device disconnect before
a result arrives. For review, compare the same diff and budget with and
without pinned, authorized intent. Record unique valid findings, missed
seeded requirements, and false positives. Do not post or approve as part of
the probe.

[^workbench]: [Linear Workbench](https://linear.app/workbench).

[^workbench-docs]: [Workbench setup and operation](https://linear.app/docs/workbench).

[^code]: [Linear Code](https://linear.app/code).

[^code-docs]: [Linear cloud coding agent](https://linear.app/docs/linear-cloud-coding-agent).

[^reviews]: [Linear Reviews and its reported benchmark](https://linear.app/reviews).

[^reviews-docs]: [Reviews setup and operation](https://linear.app/docs/reviews).

[^review-agent]: [Linear Review Agent](https://linear.app/docs/review-agent).

[^agent-api]: [Developing the Agent Interaction](https://linear.app/developers/agent-interaction).

[^signals]: [Agent signals](https://linear.app/developers/agent-signals).

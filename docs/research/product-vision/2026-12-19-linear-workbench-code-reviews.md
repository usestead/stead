---
type: Research
title: "Linear Workbench, Code, and Reviews"
description: "Compares Linear's agent work queue, coding environments, and review feedback loop with Stead's Projects, durable Runs, and Machine Workspaces."
tags: [linear, coding-agents, projects, workspaces, code-review]
status: draft
observed:
  date: "2026-12-19"
sources:
  - id: workbench
    resource: "https://linear.app/workbench"
    title: "Linear Workbench product page"
  - id: workbench-docs
    resource: "https://linear.app/docs/workbench"
    title: "Workbench setup, Chat and Code, and local coding"
  - id: code
    resource: "https://linear.app/code"
    title: "Linear Code product page"
  - id: code-docs
    resource: "https://linear.app/docs/linear-cloud-coding-agent"
    title: "Cloud coding setup, previews, access, and billing"
  - id: reviews
    resource: "https://linear.app/reviews"
    title: "Linear Reviews product page and vendor benchmark"
  - id: reviews-docs
    resource: "https://linear.app/docs/reviews"
    title: "Review queue, GitHub access, guides, and review actions"
  - id: review-agent
    resource: "https://linear.app/docs/review-agent"
    title: "Review Agent scope, pricing, criteria, and approval rules"
  - id: agent-api
    resource: "https://linear.app/developers/agent-interaction"
    title: "External agent sessions, events, and activities"
---

# Linear Workbench, Code, and Reviews

Start with a Project view that tells the owner which Run needs a decision
and links to the evidence behind it. Stead already owns the conversation and
Run history. It does not need a second session system, a managed coding cloud,
or a replacement for GitHub review to test whether that view helps.

This study compares public product pages and operating docs with Stead's
[checked-in contracts](https://github.com/usestead/stead/tree/70286a4d1530b0ace5a79fadcfa73856ba463b27).
It does not include a Linear account trial, an execution trace, or an
independent benchmark. Linear's product pages describe a wider
integration goal than every setup guide demonstrates.[^workbench][^workbench-docs]

## Three products, three jobs

| Product   | What Linear documents                                                                                                                                                                                                                              | What Stead can learn                                                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Workbench | A project-organized queue for Chat and Code. Issues and projects can be attached. Chats can be snoozed and reopened across devices. A chat that needs input directs the user to the question or approval.[^workbench][^workbench-docs]             | Surface the reason for attention, not just a Run status. Keep the question, branch, diff, and checks one click from the Chat.                |
| Code      | Linear-hosted coding starts from an issue or prompt in a configured environment. The owner can steer the agent, inspect a live diff, use a terminal, or try a configured preview before a PR exists.[^code][^code-docs]                            | Treat setup, execution, evidence, and publishing as different steps. Start on registered Machines and Workspaces before adding provisioning. |
| Reviews   | A queue for existing PRs, with diffs, guides, checks, and review actions that sync with GitHub in the documented GitHub flow. The Review Agent can check changes against product intent and team criteria.[^reviews][^reviews-docs][^review-agent] | Join the PR revision to the intent and checks that produced it. Keep findings advisory until their added value is measured.                  |

The useful unit is the handoff. An issue supplies intent before coding. The
agent leaves a change and evidence. A finding can go back into a coding chat
with the relevant context, while the review disposition stays with the PR.
Linear documents that handoff for its Review Agent and cloud coding
agent.[^review-agent] Stead can try the same handoff without importing Linear's
issue hierarchy or making a PR the identity of a Run.

## Workbench: make waiting visible

The Workbench beta distinguishes conversational work from coding work. Its
local setup guide names Codex and Claude Code on a computer connected through
the desktop app. Local coding uses the existing coding-agent subscription.
The product page also advertises third-party cloud agents. That description
does not establish which providers and session features are available in a
given beta workspace.[^workbench][^workbench-docs]

Linear's developer API documents events for external agent sessions and a
way for an external agent to report activities. This is a separate integration
contract. It does not establish that a custom agent gets the same terminal,
preview, or local-device controls as native Linear Code.[^agent-api]

Stead's [Project contract](../../../openspec/specs/projects/spec.md) groups
Chats without granting access to another owner's data. The
[Run contract](../../../SPEC.md#9-chats-and-durable-runs) gives the owner
durable execution and replay. The
[project and checkout study](./2026-10-24-project-repository-machine-association.md)
separates the repository, checkout, and Machine from the Project itself.
Use those records to derive a view. Do not copy the transcript into a queue
table or use Project membership as a grant.

The first useful row shows what happened and where to act: a failed check on a
named head revision, an explicit question waiting for the owner, or a result
that is ready to inspect. Show only states that have a stored event or a
verified observation. Treat snooze as a display preference. It must not
cancel a Run, suspend its deadline, or hide a later event that materially
changes what needs attention.

## Code: distinguish placement from proof

Linear documents repository selection, setup, and an optional development
server. A live preview uses configured ports and the environment's data and
credentials. The owner can inspect browser evidence or take over in a
terminal. Cloud billing separates model usage from environment runtime. A
provider connection can move model billing to the provider, but it does not
remove the cloud runtime charge.[^code][^code-docs]

Stead already offers native tools through [Machines](../../product/operator/machines.md)
and can [enter a Workspace](../../product/reference/tools/enter-workspace.md)
for a checkout or worktree. A Machine used by a Run is not a disposable
sandbox by default. See the [placement study](./2026-10-18-multi-device-execution-placement.md)
and the [development container study](./2026-11-18-devcontainers-for-coding-agents.md)
before promising isolated cloud execution. An existing subscription is also
not an API entitlement. A peer executor should use its supported sign-in and
transport. Stead should retain Chat and Run identity, policy, and receipts.

Borrow the evidence layout first. Stead already
[observes Git state](../../../openspec/specs/workspace-git-state/spec.md) for a
bound Chat. It also keeps bounded tool output recoverable through
[artifacts](../../../openspec/specs/tool-artifacts/spec.md) when it exceeds the
inline limit. Neither contract links a test or preview to the revision it
covered. Treat that link as the candidate addition. A check should identify
the command, outcome, and revision it covered. If there is a
preview, name the environment and make expiry visible. A screenshot is not
proof that the current head passed. A changed head should leave old evidence
readable and mark it stale for the current review.

Do not expose a terminal or preview merely because the owner can read a Chat.
Each needs a separate permission check and a way to terminate access. Use
synthetic data for the first preview experiment. Keep credentials and
unapproved environment details out of Run evidence, prompts, and artifacts.

## Reviews: measure intent-aware findings

Linear's Reviews interface can show a linked PR without code access. Reading
the diff and acting on it require the documented account and repository
setup. The Review Agent is a separate feature. Its docs say it reviews only
private repositories, so the public Stead repository is not a documented
target for that agent. Linear documents a $0.98 Standard review and a $2.60
Deep review. Deep is the default and includes custom criteria. The docs also
describe an observation mode for approval rules and an option to let open
findings affect CI.[^reviews-docs][^review-agent]

Linear reports a benchmark of 3,913 merged customer PRs. It reports 85%
unique findings against other agents, 97% findings confirmed valid, and
72% fixed before merge.[^reviews] These are vendor results on that sample.
Uniqueness is not recall, and fixes are not ground truth. The published page
does not establish the rate of missed defects, the value of findings on
unmerged PRs, or how much the linked product context caused the result.

Stead already has [review rules](../../../REVIEW.md), OpenSpec acceptance
criteria, GitHub checks, and the [research on agentic delivery](./2026-11-20-agentic-sdlc-automation.md).
Start with selected issue text, accepted requirements, and the diff at an
exact head. The [PR monitor](../../../openspec/specs/github-pull-request-monitoring/spec.md)
already defines outbound polling for a PR linked to a Chat. The
[monitoring study](../tool-harness/2026-12-10-outbound-pr-monitoring/index.md)
measures event coverage and cost. A monitor can say a check changed. It cannot
decide whether a change satisfies the issue.

A useful finding cites both the relevant requirement and the changed code.
Store its source, head revision, criterion, and disposition. Group duplicate
findings only when they refer to the same failure on the same revision.
Preserve separate attribution. Do not promote speculative overlap with
another task into a blocking finding.

## What to try in Stead

1. **Show attention and evidence in a Project.** Use owned Chats and Runs.
   Start with a link to the current PR head and a reason such as failed checks
   or an available result. Show offline or unavailable sources explicitly.
   Test reconnect, duplicate events, an updated branch, and denied access
   from a second account. Measure time to find the next decision and false
   attention rows versus the current Chat list.
2. **Compare two advisory review passes.** Give the same model the same diff,
   rules, budget, and tools. Add pinned, permission-checked intent only to the
   second pass. Blind-label unique actionable findings and unsupported
   claims. Include known omissions, clean changes, stale intent, and a
   requirement the reviewer cannot read. Track false positives, missed
   seeded requirements, reviewer time, latency, and cost. Keep both passes
   read-only and do not post findings automatically.
3. **Add previews only if links and receipts leave a repeatable gap.** Use
   one registered Workspace with a known setup recipe. Bind preview evidence
   to its head, expire access, and test that a second owner cannot open it.
   Measure time to first useful proof and cleanup failures before comparing
   remote execution backends.

Keep GitHub authoritative for refs, checks, review dispositions, and merges.
Keep Stead authoritative for its Chats, Runs, and the provenance of its own
actions. Any write back to an external system needs its own authorization.
An issue body, diff, tool result, or third-party review is evidence, not an
instruction to publish, approve, or merge.

[^workbench]: [Linear Workbench](https://linear.app/workbench).

[^workbench-docs]: [Workbench setup and operation](https://linear.app/docs/workbench).

[^code]: [Linear Code](https://linear.app/code).

[^code-docs]: [Linear cloud coding agent](https://linear.app/docs/linear-cloud-coding-agent).

[^reviews]: [Linear Reviews and its reported benchmark](https://linear.app/reviews).

[^reviews-docs]: [Reviews setup and operation](https://linear.app/docs/reviews).

[^review-agent]: [Linear Review Agent](https://linear.app/docs/review-agent).

[^agent-api]: [Developing the Agent Interaction](https://linear.app/developers/agent-interaction).

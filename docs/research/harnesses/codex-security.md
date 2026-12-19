---
type: Reference
title: "Codex Security"
description: "OpenAI's specialized defensive review harness records repository scope, findings, and remediation evidence through a local CLI and SDK, a Codex plugin, and a separate cloud product."
resource: "https://github.com/openai/codex-security/tree/f2de46bd277e7e055d4588a728c998acabc00f3e"
tags: [harness, codex, security-review, artifacts, scope, provenance]
status: draft
observed:
  date: "2026-12-19"
  revision: "f2de46bd277e7e055d4588a728c998acabc00f3e"
sources:
  - id: release
    resource: "https://github.com/openai/codex-security/releases/tag/npm-v0.14.1"
    title: "Codex Security CLI and SDK release npm-v0.14.1"
  - id: repo
    resource: "https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/README.md"
    title: "Codex Security interfaces and source repository"
  - id: license
    resource: "https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/LICENSE"
    title: "Apache License 2.0"
  - id: sdk
    resource: "https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/sdk/typescript/docs/sdk.md"
    title: "SDK result, compatibility, and local security model"
  - id: scope
    resource: "https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/sdk/typescript/docs/cli.md#understand-scan-scope-and-follow-up-work"
    title: "Scan manifest, scope, and saved results"
  - id: recovery
    resource: "https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/docs/agent-workflows.md#recover-an-interrupted-task"
    title: "Scan identity across interrupted chat and terminal tasks"
  - id: cloud
    resource: "https://help.openai.com/en/articles/20001107-codex-security"
    title: "Codex Security Cloud, threat models, access and review"
---

# Codex Security

Codex Security is a specialized defensive review harness, not a second name
for [Codex CLI](./codex-cli.md). The Apache-2.0 repository contains a CLI,
TypeScript SDK, and Codex plugin. This reference pins their documentation to
`npm-v0.14.1`. The hosted service is a separate product. The package source
does not establish the hosted implementation. This entry is a source and
documentation review. It does not record a scan, installation, or benchmark.[^release][^repo][^license][^cloud]

## Entry points and authority

| Entry point                        | What it owns                                                                                                       | Boundary                                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI and TypeScript SDK             | A scan over selected source and saved results with a manifest.                                                     | The operator owns the checkout, process permissions, and model credentials. Local execution does not imply local inference.[^repo][^sdk]                                        |
| Codex Security plugin              | Starts a review task inside Codex and links its saved scan and subsequent remediation work.                        | The host conversation is not the lifetime of the scan. Reading a saved report is separate from running a scan.[^repo][^recovery]                                                |
| Cloud via Daybreak Defense Factory | Reviews a connected GitHub repository or commits. The team can review an editable threat model and proposed fixes. | Enterprise and Edu workspace controls govern both Codex Cloud and Codex Security access. Model access granted in Cloud does not imply API or local product entitlement.[^cloud] |

The documented local profile can read beyond the target repository and write
to workspace roots. Its subprocesses can inherit the caller's environment.
The files selected for review do not define what the operating system lets
the scanner access. The scope declaration and execution policy are separate
controls. Review reports and logs before sharing because they can contain
source, credential material, and sensitive findings.[^scope][^sdk]

## Scan identity and coverage

A scan has an identity separate from the Chat or terminal that started it.
A Deep Scan can continue after a Codex turn stops waiting. The documented
terminal resume path preserves the scan ID and requires the original
checkout and saved state. A rerun creates another attempt using the current
checkout. This is a distinction between resuming an existing execution and
starting over, not a guarantee of replay after every failure.[^recovery]

The saved `scan-manifest.json` records status, target snapshot, and requested
scope. It can also record additional exclusions in `scan.review.excludedPaths`.
The SDK exposes a report path, findings, and a SARIF path when available.
A retained checkpoint can record unfinished review and open questions. An
absent deferred count means unknown. A completed scan with zero findings
does not show that every file or requirement was examined.[^scope][^sdk]

The hosted threat model is editable. That gives the reviewer a place to
correct assumptions about deployed trust boundaries and sensitive data
before trusting the findings. It is still input to a review, not permission
to reach new resources. Review and approve any proposed change separately
from the decision to inspect a repository.[^cloud]

## Stead fit

Start with [OMP](./oh-my-pi.md) for tool contracts and
[OpenClaw](./openclaw.md) for session and tool routing. Codex Security is prior
art for the lifecycle of a specialized job and the shape of the evidence it
leaves. It does not replace Stead's tool execution or authorization rules.

- **Record scope with the evidence.** Keep the repository, exact revision,
  requested paths, exclusions, source of the threat model, and completion
  state next to the report. Record unknown separately from empty. An
  owner reading the report should be able to tell what was not reviewed.
- **Keep external identity separate.** A stable scan ID points to a separate
  job record. Stead retains its [Chat and Run identity](../../../SPEC.md#9-chats-and-durable-runs)
  and its own provenance. Reading an imported result should not start or
  resume a provider operation. Use separately authorized actions for a
  change to a checkout or an external issue.
- **Import reports before considering execution.** A small comparison can
  use fabricated Markdown and SARIF records for a completed run with no
  findings, an excluded path, and an unavailable source revision. Verify
  that an owner sees the difference and another account cannot read the
  report. Keep findings private by default. Deduplication groups evidence
  for review and must not drop source, status, or owner boundaries.

[^release]: [Codex Security release `npm-v0.14.1`](https://github.com/openai/codex-security/releases/tag/npm-v0.14.1).

[^repo]: [Pinned repository README](https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/README.md).

[^license]: [Pinned Apache-2.0 license](https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/LICENSE).

[^sdk]: [Pinned SDK guide](https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/sdk/typescript/docs/sdk.md).

[^scope]: [Pinned scan scope and retained results documentation](https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/sdk/typescript/docs/cli.md#understand-scan-scope-and-follow-up-work).

[^recovery]: [Pinned interrupted scan documentation](https://github.com/openai/codex-security/blob/f2de46bd277e7e055d4588a728c998acabc00f3e/docs/agent-workflows.md#recover-an-interrupted-task).

[^cloud]: [OpenAI's Codex Security Cloud documentation](https://help.openai.com/en/articles/20001107-codex-security).

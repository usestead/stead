## Why

The assistant meets problems that nobody records: a tool that refuses a valid argument, a
configuration that does not match its description, a web page that tries to redirect the task. When
it finds a workaround, the Run succeeds and the evidence stays buried in one Chat.
[#2471](https://github.com/usestead/stead/issues/2471) asks for a place to put these observations,
so that a person, and later an analysis agent, can find the recurring ones.

## What Changes

- One new tool, `report({ type, description })`. `type` is one of `tool`, `configuration`, `model`,
  `context`, `prompt_injection`, or `other`. `description` is free text of at most 2,000
  characters.
- A new Chat-owned record, the **report**. Stead fills in everything else from the Run: the owner,
  the Chat, the Run, the tool call, the serving model, the Stead version, and the time.
- **Settings → Reports** lists the owner's own reports, newest first, with a type filter, a link to
  the turn that produced each one, and a delete action.
- **Administration → Reports** lists the reports of all owners, read-only, with the owner's name
  and email.
- The store refuses more than 20 reports for one Run, redacts configured credentials before it
  stores a description, and deletes the reports of a deleted Chat.

## Decision that differs from the issue

The issue proposed counts only for Administration and asked for an explicit design before raw
cross-owner content is shown. Leo decided on 2026-12-24 that Administration lists the reports of all
users. This change is that design. The consequence is that **a listed administrator reads text the
assistant wrote during another owner's Chat**. Four limits apply:

- the tool prompt tells the model that administrators read reports, and to leave out secrets,
  personal data, and quoted messages;
- Settings → Reports tells the owner the same;
- Administration shows the Chat and Run ids as text and never the Chat title or a message;
- the operator can turn the tool off with `tools.permissions.report: false`.

## Non-goals

- Automatic analysis, grouping, a second model call, or any automatic change. The records are
  structured so that a later change can read them.
- Any outbound submission: no telemetry, GitHub issue, or notification.
- Evidence references as arguments. The model names the tool, file, or URL in the description, and
  Stead claims nothing about it. The Run link leads to the recorded tool calls.
- Severity, status, dismissal, and resolution. An owner deletes a report that is not useful.
- An owner-level switch. The operator's permission group is the only control.
- `read` or `search` access to reports for the assistant.

## Assumptions

- Deletion of the Chat deletes its reports. No report outlives the content that it describes.
- A report on an archived Chat is recorded. A live Run can continue after archive, and a report
  changes nothing that the owner sees in the Chat.
- Reports have no other expiry. The per-Run limit bounds growth.

## Capabilities

### New Capabilities

- `assistant-reports`: the report record, the `report` tool, the owner list and delete, and the
  Administration list.

### Modified Capabilities

None. Administration access itself (`instance-config`) does not change; the new route requires it.

## Impact

- `apps/api`: one tenant table under forced RLS with an owner policy and a SELECT-only
  Administration policy, one tool, one Nest module with three routes, and the regenerated OpenAPI
  document and client.
- `apps/web`: a page in Settings and a page in Administration.
- `apps/api/stead.config.jsonc.example`: a `report` allow group. An existing installation must add
  it, or the tool returns `no_allow`.
- `docs/product`: the glossary, the tool reference, the administration page, and the threat model.
- No new dependency.

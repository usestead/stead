---
summary: "The report tool: records a problem with Stead that the assistant observed during a Run"
read_when:
  - you need to know what a model's report call stores and who can read it
  - you need to know why a report call is refused
spec: assistant-reports
configured_by: ../../operator/tool-call-permissions.md
---

# report

## Purpose

`report` records one observation of the assistant about Stead: a tool that
behaves wrongly, a configuration problem, defective model output, a context
problem, or a suspected prompt injection. A report stores a record only. It
notifies nobody, sends nothing out of the installation, and starts no work.

A report is an observation of a model, not a verified incident. Text that the
assistant read can influence it.

## Arguments

Pass `type` and `description`. `type` is `tool`, `configuration`, `model`,
`context`, `prompt_injection`, or `other`. `description` is plain text of 1 to
2,000 characters. Any other argument is refused.

## Result

A successful call returns the report ID.

## Behavior

Stead takes the owner, Chat, Run, model, Stead version, and time from the Run.
The model cannot supply them. After a model switch, the report names the model
that serves the Run at the time of the call.

Stead replaces configured credential values in the description before it stores
the report. It cannot recognize a secret that is not in the instance
configuration.

An archived Chat accepts a report from a Run that is still live. A fork or a
public share does not copy or show reports, and deleting the Chat deletes them.

`report` is read-only for [permission modes](../permission-modes.md): a
`read-only` Run can call it.

**Settings → Reports** lists the owner's reports, newest first, 25 at a time,
with how many there are of each type. The owner can filter by type, open the
Chat at the turn that produced a report, and delete a report. A deleted report is gone for every reader. The page shows the
description as plain text, so markup in it is neither rendered nor followed.

**Administration → Reports** lists the reports of all owners, read-only, for
users with [Administration access](../../operator/administration.md). It adds
the owner's name and email and shows the Chat and Run as ids.

## Bounds

A Run holds at most 20 reports.

## Errors

A call above the bound is `limit`. A call from a Chat that was deleted is
`not_found`. In a `default` or `read-only` Run, a call without an allowing
`report` permission group is rejected as `permission_denied`. A `bypass` Run
does not consult the group. A refused call stores nothing. After any failure the Run continues.

## Configured by

The operator allows calls with the `report` permission group. Set the group to
`false` and Stead does not offer the tool. See
[tool call permissions](../../operator/tool-call-permissions.md).

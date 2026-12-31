---
summary: "The link tool: records that the current Chat is associated with one GitHub pull request or GitLab merge request"
read_when:
  - you need to know what a model's link call stores and returns
  - you need to know why a link call is refused
spec: chat-links
configured_by: ../../operator/tool-call-permissions.md
---

# link

## Purpose

`link` adds a Chat link from the current Chat to one GitHub pull request or one
GitLab merge request, to record that the Chat worked on it. A link stores a
record only. It reads and watches nothing, and it sends no request. To watch a
GitHub pull request, use [`monitor`](monitor.md).

## Arguments

Pass `path`, one of these URLs:

- `https://github.com/OWNER/REPO/pull/N`
- `https://gitlab.com/GROUP/PROJECT/-/merge_requests/N`, with any number of
  nested groups. The form without `/-/` is accepted and stored with it.

Stead removes a query and a fragment, so a copied comment URL links its pull
request or merge request. Any other URL is refused.

## Result

A successful call returns the stored link URL. The link records the Run that
added it.

## Behavior

The link key is the URL with its repository path in lowercase. Two URLs
with the same link key are one link, and the link keeps the URL of its first
add. Linking a URL that the Chat already links succeeds and changes nothing.

`link` is read-only for [permission modes](../permission-modes.md): a
`read-only` Run can call it. A fork or a public share of the Chat does not copy
its links, and deleting the Chat deletes them.

## Bounds

A Chat holds at most 50 links. A link that the Chat already has still succeeds
at that limit. The number is at most 2,147,483,647.

## Errors

A URL of neither form is `invalid_path`. A new link on a Chat
with 50 links is `limit`. A link on an archived Chat is `archived`, also from a
Run that continues after the archive. In a `default` or `read-only` Run, a call
without an allowing `link` permission group is rejected as `permission_denied`.
A `bypass` Run does not consult the group.

## Configured by

The operator allows calls with the `link` permission group. See
[tool call permissions](../../operator/tool-call-permissions.md).

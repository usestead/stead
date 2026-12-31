---
summary: "The unlink tool: removes one pull request or merge request link from the current Chat"
read_when:
  - you need to know what a model's unlink call removes
  - you need to know why an unlink call is refused
spec: chat-links
configured_by: ../../operator/tool-call-permissions.md
---

# unlink

## Purpose

`unlink` removes a Chat link that [`link`](link.md) or the owner added to the
current Chat. The pull request or merge request itself does not change, and
Stead sends no request.

## Arguments

Pass `path`, a URL that [`link`](link.md#arguments) accepts.

## Result

A successful call returns the URL of the removed link.

## Behavior

Stead removes the link with the same link key: the URL with its repository path
in lowercase. A spelling that differs only in the case of that path removes the
same link. `unlink` is read-only for
[permission modes](../permission-modes.md).

## Errors

Any other URL is `invalid_path`. A pull request or merge request that the Chat
does not link is `not_found`. An unlink on an archived Chat is
`archived`. In a `default` or `read-only` Run, a call without an allowing
`unlink` permission group is rejected as `permission_denied`. A `bypass` Run
does not consult the group.

## Configured by

The operator allows calls with the `unlink` permission group. See
[tool call permissions](../../operator/tool-call-permissions.md).

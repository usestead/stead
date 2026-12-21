---
"api": minor
---

- Owner-declared MCP servers run in their owner's Runs, with or without a
  Workspace. A `read-only` Run starts none of them, and the Runs of another
  owner never get them.
- A declared server runs on the hub and sends requests only inside a Run. Each
  request passes address admission with no private-host exemption and follows
  no redirect. The header value goes only to the declared origin and is
  redacted from results. A `401` needs a new value in Settings, and a purged
  value makes the server unavailable as `header_missing`.
- A declared tool is offered without a `tools.permissions` key. The new
  operator switch `mcpOwnerServers.allowCalls` (default `false`) allows a call
  to a declared tool that has no permission group, with the reason
  `owner_server_allow`; a group for that tool still governs it.
- A Workspace server named like a declaration of the Chat's owner, or a
  declaration named like an operator server added later, is unavailable as
  `name_collision`.

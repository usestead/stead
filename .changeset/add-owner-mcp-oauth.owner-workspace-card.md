---
"api": minor
"web": minor
---

- When an owner enters a Workspace whose MCP entry with `oauth` needs a login,
  the reply shows a login card beside the entry result: the server, the origin
  that receives the token, the login host, and the registrable-domain warning.
  It offers Connect, or Confirm when the owner's grant of that server only
  lacks a binding for this Workspace. The card never reaches the model, a
  compaction, search, a public share, or a shared fork.

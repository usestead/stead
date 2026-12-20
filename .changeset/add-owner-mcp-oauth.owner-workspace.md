---
"api": minor
---

- The hub opens a Workspace MCP entry with `oauth` itself, with the grant of the
  Chat's owner, and the Machine receives no token and no request to open it. The
  grant applies only while a grant binding of that owner, Workspace root, and
  entry applies. Without one the server is unavailable as `auth`, also when the
  owner holds a grant of that server, and a disconnected binding stops the next
  request.
- A Workspace entry with `oauth` named like an operator server, in any ASCII
  case, never shadows it and is unavailable as `name_collision`.
- Its connection runs only inside a Run attempt: outside one it sends nothing
  but a tokenless close. It reconnects only at an attempt start, and a changed
  grant or a new binding reconnects it before the tool catalog.

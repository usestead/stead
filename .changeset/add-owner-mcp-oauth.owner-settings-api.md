---
"api": minor
"web": patch
---

- `POST /api/v1/me/mcp/servers/<id>/connect` starts a login for an owner's own
  MCP server, `GET /api/v1/me/mcp/bindings` lists the grant bindings of the
  caller, and `GET /api/v1/me/mcp/servers` returns the login state of each
  `oauth` declaration. None of them returns a secret, and the reads connect to
  no server.
- A disconnected login or grant binding takes a connected server down at the
  next Run, before its tools are offered.
- A login callback protects its `code` and `state` only after it finds the login
  of the caller, so a request with no login cannot add text to the values that
  Stead redacts.

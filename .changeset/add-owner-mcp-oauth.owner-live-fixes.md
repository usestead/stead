---
"api": patch
"web": patch
---

- Offer the tools of remote MCP servers that need a session id and answer `400`
  to the first listen request. Before, their tools never reached a Run.
- Keep the login of an MCP server that answers `401` for an expired session.
  Before, the owner or operator had to log in again.
- Offer the tools of an owner's MCP server in the first Run after an idle time.
  That Run waits up to 5 seconds for a server that ended its idle session.
- The API log no longer tells operators to run `mcp:login` for a server whose
  owner must connect it.
- The Confirm button of an MCP login card shows "Confirmed" and takes no second
  click.
- Accept a login or a token refresh whose answer holds an empty `scope`, as
  Sentry sends. Before, the login failed, and a refresh lost it.
- The API log names the reason of a failed owner login.

---
"api": patch
"web": patch
---

- Offer the tools of remote MCP servers that need a session id and answer `400`
  to the first listen request. Before, their tools never reached a Run.
- Keep a remote MCP server connected when it ends its listen stream normally.
  Before, a Chat that was idle for some minutes could lose its tools for one Run.
- The API log no longer tells operators to run `mcp:login` for a server whose
  owner must connect it.
- The Confirm button of an MCP login card shows "Confirmed" and takes no second
  click.

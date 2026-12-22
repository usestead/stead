---
"api": minor
"web": minor
---

- A Run that starts without an owner's MCP server because the server needs a
  login shows a login card in its reply, live and after a reload. The card
  offers Connect or Confirm for a Workspace entry and names a server that the
  owner declared. It appears once for each required action, and the model, a
  public share, and a shared fork never receive it.
- The tool availability reminder names an owner's MCP server that needs a login
  before any of its tools is known, with the reason only.

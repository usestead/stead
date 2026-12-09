# Scoped MCP authorization research

Research for the map [Owner-scoped MCP server authorization](https://github.com/usestead/stead/issues/2290).
Noncanonical: the bundle approves no product change, and OpenSpec wins any
disagreement.

- [Prior art](./prior-art.md) - How LibreChat, LiteLLM, OpenClaw and Open WebUI hold per-user MCP OAuth grants, what they do when a server changes, and what each does when no grant exists.
- [OAuth client identity](./oauth-client-identity.md) - Issue [#2293](https://github.com/usestead/stead/issues/2293): whether Stead registers one OAuth client per installation and issuer or one per Owner, with the registration mechanisms, the shared callback, and the installed library.

Related: the [MCP transport study](../2026-08-07-mcp-transport.md), the
[harness index](../../harnesses/index.md), and the
[OpenClaw reference](../../harnesses/openclaw.md).

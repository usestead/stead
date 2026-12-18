---
"api": minor
"web": minor
---

- Add the operator settings `mcpOAuth.privateHosts`, `mcpOAuth.clients`, and
  `mcpOAuth.clientMetadataDocument` for MCP OAuth. The installation serves
  its client metadata document at `/oauth/mcp/client.json`; a listed or
  registered client uses a redirect URI for each issuer. A registered client
  needs an authorization server whose authorization and token endpoints have
  the same origin, or that advertises `iss` support. `credential:status`
  lists no MCP client registration, and `credential:rotate-keys` re-encrypts
  it. All of it takes effect with OAuth servers.
- Add the `oauth` field to an operator remote `mcpServers` entry. A server with
  `oauth` on reports the unavailable reason `auth` ("login required") and opens
  no connection until a later release connects it with a stored grant.
- Add the commands `mcp:login`, `mcp:status`, and `mcp:disconnect` and the
  callback page `/oauth/mcp/callback`. `mcp:login <server>` prints an
  authorization URL, waits for the completion value that the callback page
  shows, and stores an installation grant that no server uses yet.
  `mcp:status` and `mcp:disconnect` start without the Credential key.

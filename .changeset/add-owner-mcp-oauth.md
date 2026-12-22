---
"api": minor
"web": minor
---

- Store MCP OAuth grants for each owner, visible only to that owner under
  row-level security. Owners list their grants with
  `GET /api/v1/me/mcp/grants` and disconnect one with
  `DELETE /api/v1/me/mcp/grants/<id>`, which also revokes its refresh token. No
  server uses an owner grant yet.
- `credential:rotate-keys` re-encrypts owner grants and reports skipped owner
  rows only as counts for each kind. The startup key check covers owner rows
  through their key ids alone, and now names only the missing key id.
- Add `credential:rotate-keys --purge-missing [--confirm]`, which deletes every
  stored Credential of a key that is no longer configured. It is a dry run
  without `--confirm`, and it starts while the startup key check fails.
- Run `pnpm db:provision-rls` after migrating: the startup key check and the
  purge use two new functions that refuse to run until it does.
- A remote Workspace entry can turn OAuth on with `oauth`. The Machine reports
  its URL and scope and never opens it, and refuses such an entry with headers,
  `authorizationServer`, an `http` URL, or an interpolation token in its URL.
  The entry stays unavailable until a later release opens it with the grant of
  the owner.
- Owners start an MCP login with `POST /api/v1/me/mcp/connect` for a Workspace
  entry of a Chat, or `POST /api/v1/me/mcp/bindings/<id>/connect` for a grant
  binding, and the callback page completes it through
  `POST /api/v1/mcp/oauth/complete` under their session. The login stores the
  grant and a grant binding for the Workspace root.
- A grant disconnect also deletes the pending logins and the grant bindings of
  its key.
- Owners confirm the use of a standing grant for a Workspace entry with
  `POST /api/v1/me/mcp/bindings` and remove a grant binding with
  `DELETE /api/v1/me/mcp/bindings/<id>`. A confirmation reads the entry again
  and replaces earlier bindings of the same entry.
- Connect warns before the authorization URL when the login is handled by
  another registrable domain than the server.

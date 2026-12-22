---
"api": minor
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

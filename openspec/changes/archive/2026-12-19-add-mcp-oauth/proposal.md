# Proposal

## Why

A remote MCP server that requires OAuth cannot be used from Stead today. The only credential is a static header, which cannot
refresh, and a login has no place to run. Hosted MCP servers are moving to OAuth, so owners and operators are locked out of them
([#1844](https://github.com/usestead/stead/issues/1844), [#2335](https://github.com/usestead/stead/issues/2335)).

Decisions are settled in the [owner-scoped MCP map](https://github.com/usestead/stead/issues/2290) (Leo, 2026-12-16) and the
tickets it links: [#1860](https://github.com/usestead/stead/issues/1860) (client library, client identity, callback),
[#1851](https://github.com/usestead/stead/issues/1851) (operator login from the installation CLI),
[#1850](https://github.com/usestead/stead/issues/1850) (grant bound to resource and issuer),
[#1849](https://github.com/usestead/stead/issues/1849) and [#2005](https://github.com/usestead/stead/issues/2005) (refresh),
[#2293](https://github.com/usestead/stead/issues/2293) (one client for each installation and issuer), and
[#2273](https://github.com/usestead/stead/issues/2273#issuecomment-7772901696) (owner Credential lane). Research:
[MCP OAuth on a self-hosted installation](../../../../docs/research/credentials/2026-11-20-mcp-oauth-self-hosted.md).

## What Changes

This change covers operator-configured servers only. Leo narrowed it on 2026-12-19 (round 7 in `design.md`). Owner grants,
remote Workspace servers with OAuth, and owner-declared servers move to the follow-up change for #2335.

**Operator OAuth, in four layers and a finalize layer, in one stack** (`tasks.md` gives branches and sizes). An
operator-declared remote server can turn `oauth` on. The operator logs in once with `mcp:login <server>`. Stead stores one
installation grant, refreshes it, and every owner's Run uses it. `operator-egress` ships the address guard.
`operator-client` ships the row key for grants and client identity (a configured client, the installation's client metadata
document, or a stored registration). `operator-login` ships discovery, the OAuth login, the callback page, and the CLI, with
an `oauth` server reporting `auth`. `operator-runtime` ships the refresher, the fetch wrapper, and the connection.

A client is the operator's configured client, else the installation's client metadata document when the origin is public
HTTPS and the server supports it, else dynamic client registration. Login always returns to the installation origin.

Added behavior beyond the briefs, each decided by Leo between 2026-12-16 and 2026-12-19 (`design.md`):

- A fixed address guard for OAuth requests, with an operator host list (D5). The shipped "guarded fetch" bounds bodies and
  refuses redirects; it does not judge addresses.
- An operator-only field `oauth.authorizationServer` for a server that publishes no protected resource metadata (D1).
- The operator switch `mcpOAuth.clientMetadataDocument`, from review round 2, for an origin that authorization servers
  cannot fetch. Leo kept it on 2026-12-17 (H3).
- Re-authorization after a `403 insufficient_scope`, from OpenClaw prior art. Leo kept it on 2026-12-17 (H3).
- A login with a client from dynamic client registration proceeds only when the authorization and token endpoints share an
  origin or the metadata advertises `iss` support (D6, round 7). Else it fails as `issuer_unverifiable` and asks for a
  configured client.

## Capabilities

### New Capabilities

- `mcp-oauth`: discovery, client registration, OAuth login, callback, installation grants, refresh, lost access,
  disconnect, address admission, and secrecy for OAuth MCP servers in operator configuration.

### Modified Capabilities

- `mcp-tools`: two requirements are modified in full (reconnect, call execution) and three are added (the `auth` state,
  recovery without a restart, and the bounded wait of that recovery).
- `credential-store`: MCP grant and client registration rows, the grant generation, and the associated data of an MCP row
  (one modified requirement).
- `instance-config`: the remote entry accepts `oauth` (one modified requirement), and `mcpOAuth` is added (one added
  requirement).

`credential-refresh` is unchanged. Its requirements apply to MCP grants by reference from `mcp-oauth`, and the refresher is
generalized, not forked.

## Impact

- API: `apps/api/src/mcp/` (OAuth modules, fetch wrapper, runtime reason `auth`), `apps/api/src/credential-store/` (row key,
  cipher, refresher, CLI commands), `apps/api/src/db/schema/` (one migration), instance configuration
  (`mcpServers.*.oauth`, `mcpOAuth.clients`, `mcpOAuth.clientMetadataDocument`, `mcpOAuth.privateHosts`), a new direct
  dependency `@modelcontextprotocol/client` 2.3.1 from the catalog.
- Prerequisite, not owned here: the chore PR [#2336](https://github.com/usestead/stead/pull/2336) from `master` that
  replaces the `@modelcontextprotocol/sdk` catalog entry with `@modelcontextprotocol/client` 2.3.1 and moves the
  `packages/mcp-workspace` imports (design G2).
- Web: the client metadata document route (`operator-client`) and a callback page (`operator-login`).
- Docs: operator MCP page, reference page, threat model, glossary (new terms in the layer that ships them), changeset.
- Security: new hub egress for URLs from server metadata, and installation grants used at the hub for every owner's Run.
  Threats and tests are in `design.md` and `tasks.md`.

## Non-goals

Owner grants, remote Workspace servers with OAuth, owner-declared servers, and their rules move to the follow-up change for #2335.
Also out of scope: stdio OAuth, Machine-network-only OAuth, org-unit grants, per-owner grants on operator servers, and
device grant. Leo deferred one more on 2026-12-16, narrowing #1860:

- **Loopback callback mode.** Revisit when an installation has an operator whose browser cannot reach the installation origin.

Leo restored Client ID Metadata Documents (#2293 order) into `operator-client` the same day. The client order is the
configured client, then the installation's client metadata document (a public HTTPS origin and a server that advertises
`client_id_metadata_document_supported` and, since round 5, `authorization_response_iss_parameter_supported`), then dynamic
client registration. A server that supports none gets configuration guidance. An operator entry can name its authorization
server for a server with no protected resource metadata.

Re-authorization after a `403 insufficient_scope` is in scope (`operator-runtime`). Other step-up flows are not.

## Assumptions

- Field names (`oauth`, `oauth.authorizationServer`, `mcpOAuth.clients`, `mcpOAuth.clientMetadataDocument`,
  `mcpOAuth.privateHosts`) and the redirect base (`WEB_ORIGIN[0]`, with an issuer segment for registered and configured
  clients) are provisional (design OQ5, OQ7, OQ11).
- Pre-launch rules apply: no compatibility paths. The live instance holds Codex rows; `operator-client` does not rewrite them.

## Open questions

Leo decided the blocking items on 2026-12-16 and in the review rounds after it. The decision record in `design.md` lists
them. OQ4 (refuse by default plus the operator list `mcpOAuth.privateHosts`) applies here. OQ1 (grant binding) and OQ2
(the operator switch for owner-declared servers) move to the follow-up change. Leo closed OQ13 in round 5: the client metadata
document is used only when the metadata advertises `iss` support. Round 7 adds the origin rule for a registered client. It
closes the case where the code goes to a token endpoint of another origin, and D6 lists the mix-up cases that stay open. OQ5, OQ7, OQ9 and
OQ11 stay open.

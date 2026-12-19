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
[MCP OAuth on a self-hosted installation](../../../docs/research/credentials/2026-11-20-mcp-oauth-self-hosted.md).

## What Changes

One change, seven implementation layers and a finalize layer in one stack (`tasks.md` gives branches and sizes):

1. **Operator OAuth, in four layers.** An operator-declared remote server can turn `oauth` on. The operator logs in once with
   `mcp:login <server>`. Stead stores one installation grant, refreshes it, and every owner's Run uses it.
   `operator-egress` ships the address guard. `operator-client` ships the row key for grants and client identity (a
   configured client, the installation's client metadata document, or a stored registration). `operator-login` ships
   discovery, the OAuth login, the callback page, and the CLI, with an `oauth` server reporting `auth`. `operator-runtime`
   ships the refresher, the fetch wrapper, and the connection.
2. **Owner grant and remote Workspace servers** (`owner-grants`, then `owner-workspace`). An owner grant, keyed by
   `(owner, resource, issuer)`, lives on the owner lane; `owner-grants` ships it with the owner login. A Workspace entry with `oauth` is read and resolved by its Machine, but the hub opens the
   connection, so no token reaches a Machine. The entry result tells the owner when a server needs a login and offers
   Connect.
3. **Owner-declared remote servers** (`owner-servers`). An owner declares remote servers in Settings. They are available in
   every Chat of that owner and use the same grant.

Every scope supports OAuth. A client is the operator's configured client, else the installation's client metadata document
when the origin is public HTTPS and the server supports it, else dynamic client registration. Login always returns to the installation origin.

Added behavior beyond the briefs, each decided by Leo on 2026-12-16 or 2026-12-17 (`design.md`):

- A fixed address guard for OAuth requests, Workspace OAuth entries, and owner-declared servers, with an operator host list (D5). The shipped "guarded fetch"
  bounds bodies and refuses redirects; it does not judge addresses.
- An operator-only field `oauth.authorizationServer` for a server that publishes no protected resource metadata (D1).
- A grant binding that makes an owner confirm the first use of a standing grant by a Workspace entry (D8, OQ1).
- An operator switch for calls on owner-declared servers, off by default (D9).
- The operator switch `mcpOAuth.clientMetadataDocument`, from review round 2, for an origin that authorization servers
  cannot fetch. Leo kept it on 2026-12-17 (H3).
- Re-authorization after a `403 insufficient_scope`, from OpenClaw prior art. Leo kept it on 2026-12-17 (H3).
- `credential:rotate-keys --purge-missing`, which deletes the rows of a removed key (H2).

## Capabilities

### New Capabilities

- `mcp-oauth`: discovery, client registration, OAuth login, callback, grants, refresh, lost access, disconnect, address
  admission, secrecy, and grant binding for OAuth MCP servers.
- `owner-mcp-servers`: Owner-declared remote servers, their isolation, availability in every Chat, and the Settings list.

### Modified Capabilities

- `mcp-tools`: four requirements are modified in full (reconnect, offer gate, Workspace configuration, call execution) and five are added
  (the `auth` state, recovery without a restart, the bounded wait of that recovery, hub-opened Workspace entries, the entry result).
- `credential-store`: MCP grant and client registration rows, the owner lane and its key rules, and the associated data of an
  MCP row (one modified requirement).
- `remote-machines`: the Machine no longer opens a Workspace entry that turns `oauth` on (one modified requirement).
- `tool-call-permissions`: the implicit allow of the owner-server switch, with the decision reason `owner_server_allow`
  (three modified requirements).
- `instance-config`: the remote entry accepts `oauth`, the operator permission and offered-tool requirements name the
  implicit allow of the owner-server switch and the offer of owner-declared servers (three modified requirements), and
  `mcpOAuth` and `mcpOwnerServers.allowCalls` are added (two added requirements).
- `tool-calling`: Workspace shadowing and name collisions extend to owner-declared servers (one modified requirement).

`credential-refresh` is unchanged. Its requirements apply to MCP grants by reference from `mcp-oauth`, and the refresher is
generalized, not forked.

## Impact

- API: `apps/api/src/mcp/` (OAuth modules, fetch wrapper, runtime reason `auth`), `apps/api/src/credential-store/` (row key,
  cipher, refresher, CLI commands, owner lane), `apps/api/src/db/schema/` (four migrations), instance configuration
  (`mcpServers.*.oauth`, `mcpOAuth.clients`, `mcpOAuth.clientMetadataDocument`, `mcpOAuth.privateHosts`,
  `mcpOwnerServers.allowCalls`), a new direct dependency `@modelcontextprotocol/client` 2.3.1 from the catalog.
- Prerequisite, not owned here: the chore PR [#2336](https://github.com/usestead/stead/pull/2336) from `master` that replaces the `@modelcontextprotocol/sdk` catalog entry with
  `@modelcontextprotocol/client` 2.3.1 and moves the `packages/mcp-workspace` imports (design G2).
- Machine wire and daemon: `packages/machine-protocol`, `crates/machine-protocol`, `crates/machine-mcp`,
  `packages/mcp-workspace` (`owner-workspace`).
- Web: the client metadata document route (`operator-client`), a callback page (`operator-login`), the entry-result Connect
  action (`owner-workspace`), a Settings section (`owner-servers`).
- Docs: operator MCP page, reference page, threat model, glossary (new terms in the layer that ships them), changeset.
- Security: new Credential holder (owner), new hub egress for Workspace and owner URLs, new owner-lane tables. Threats and tests are
  in `design.md` and `tasks.md`.

## Non-goals

Stdio OAuth, owner-declared stdio, Machine-network-only OAuth, org-unit grants, per-owner grants on operator servers,
device grant, static headers on owner-declared servers, and any use of an owner grant outside a Run. Leo deferred one more on
2026-12-16, narrowing #1860:

- **Loopback callback mode.** Revisit when an installation has an operator whose browser cannot reach the installation origin.

Leo restored Client ID Metadata Documents (#2293 order) into `operator-client` the same day. The client order is the configured client,
then the installation's client metadata document (a public HTTPS origin and a server that advertises
`client_id_metadata_document_supported` and, since round 5, `authorization_response_iss_parameter_supported`), then dynamic
client registration. A server that supports none gets configuration
guidance. An operator entry can name its authorization server for a server with no protected resource metadata. Workspace and
owner-declared entries cannot.

Re-authorization after a `403 insufficient_scope` is in scope (`operator-runtime`). Other step-up flows are not.

## Assumptions

- Field names (`oauth`, `oauth.authorizationServer`, `mcpOAuth.clients`, `mcpOAuth.clientMetadataDocument`, `mcpOAuth.privateHosts`, `mcpOwnerServers.allowCalls`) and the redirect base (`WEB_ORIGIN[0]`, with an issuer segment for registered and configured clients) are provisional (design OQ5, OQ7, OQ11).
- The Machine daemon and the hub ship from one tree; there is no version negotiation for the new wire fields.
- Pre-launch rules apply: no compatibility paths. The live instance holds Codex rows; `operator-client` does not rewrite them.

## Open questions

Leo decided the blocking items on 2026-12-16: OQ1 (grant binding), OQ2 (operator switch `mcpOwnerServers.allowCalls`, off by
default), and OQ4 (refuse by default plus the operator list `mcpOAuth.privateHosts`). Leo also decided R1 to R4 of the review
the same day (called D1 to D4 in his message): loopback deferred, CIMD restored, an operator-named authorization server, a
narrow key-id aggregate and owner-lane logins, the CLI-held completion secret, and owner-only grant visibility. His round-2
decisions E1 to E5 followed: a 401 after a refresh is lost access, a changed grant reconnects inline at attempt start (this
closes OQ6), a grant binding names the Machine and the Workspace root path (revised by Leo on 2026-12-17 to follow Claude Code's project approval), an installation login has no row, and six
implementation layers (this supersedes OQ10), later split to seven. The decision record in `design.md` lists them all. OQ11, the provisional names
of the two new settings, is new. Leo closed OQ13 in round 5: the client metadata document is used only when the
metadata advertises `iss` support, so the per-issuer redirect URI or the `iss` check defends every client kind against mix-up.

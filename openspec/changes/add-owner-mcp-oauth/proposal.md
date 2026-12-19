# Proposal

## Why

An owner cannot use a remote MCP server that requires OAuth, and cannot keep a server list of their own. Only operator
configuration can turn OAuth on, since `add-mcp-oauth` shipped on 2026-12-19, and a Workspace remote entry still has only
static headers that its Machine sends. [#2335](https://github.com/usestead/stead/issues/2335) asks for owner grants for
Workspace servers and owner-declared servers in Settings.

Decisions come from the [owner-scoped MCP map](https://github.com/usestead/stead/issues/2290) and its questions
([#2291](https://github.com/usestead/stead/issues/2291), [#2292](https://github.com/usestead/stead/issues/2292),
[#2294](https://github.com/usestead/stead/issues/2294), [#2295](https://github.com/usestead/stead/issues/2295),
[#2296](https://github.com/usestead/stead/issues/2296)), the round-6 combined proposal at `b8388c987f`, the archived
operator change [`2026-12-19-add-mcp-oauth`](../archive/2026-12-19-add-mcp-oauth/proposal.md), and Leo's decisions of
2026-12-19 (L1 to L9 in `design.md`).

## What Changes

- **Owner grants** on the owner RLS lane of `stored_credentials`: one grant for each owner, resource, and issuer, shared by
  every declaration. The owner lists and disconnects their own grants. The startup key check reads key ids only, rotation
  re-encrypts owner rows, and `credential:rotate-keys --purge-missing` deletes the rows of a removed key.
- **Owner logins.** An owner starts a login with Connect. The login is a row of `mcp_oauth_logins` with an `o.` state, and
  the callback page completes it through `POST /mcp/oauth/complete` under the session of the owner. A grant or binding
  disconnect cancels the pending logins of its key.
- **Workspace OAuth entries.** A remote entry in `.mcp.json` or `.stead/mcp.json` can turn `oauth` on. The Machine still
  reads and resolves it, but the hub opens the connection, so no token reaches a Machine. A grant binding (the approval of
  the owner for one Workspace root) gates the use of a standing grant. The entry result offers Connect and Confirm.
- **Owner-declared servers.** An owner declares remote servers in Settings, each with one authentication mode: `oauth`,
  `none`, or `header`. A header value is a write-only owner Credential that goes only to the declared origin. Declared
  servers are available in every Chat of the owner. `mcpOwnerServers.allowCalls`, off by default, lets their tools run in
  `default` mode without a permission group, with the reason `owner_server_allow`.
- **Run rules.** Owner Credentials serve only Runs whose origin is `owner` or `agent`, and only inside a Run attempt. A
  server with no grant fails alone, and the Run does not wait for a login. A display-only login notice tells the owner
  where to connect. For a Workspace entry it carries the Connect or Confirm card of the entry result (L7). Settings offers Connect on declarations and on grant bindings.
- **Mix-up.** The Connect response warns when the issuer has another registrable domain than the resource. Two limits of
  the mix-up defense are accepted risks for Workspace and owner sources.

Behavior added beyond the brief of #2335, each from Leo on 2026-12-19: the header mode (L3), the login notice (L4), and
the registrable-domain warning (L5). Leo reversed the round-6 non-goal "static headers on owner-declared servers" with
L3.

## Capabilities

### New Capabilities

- `owner-mcp-servers`: owner-declared remote servers, their authentication modes, the header value, isolation,
  availability in every Chat of the owner, and the Settings list and its actions.

### Modified Capabilities

- `mcp-oauth`: owner logins and their fences, owner grants, grant binding, Run rules for owner Credentials, admission of
  Workspace and owner URLs, the registrable-domain warning, and the accepted mix-up risks (ADDED). Fourteen requirements
  are modified for owner and Workspace sources, among them "Grant secrets never escape" (the `state` in a Connect
  response) and "The authorization URL names the server, the resource, and the issuer".
- `mcp-tools`: the hub opens a Workspace OAuth entry, the entry result offers Connect and Confirm, and a display-only
  login notice tells the owner about a missing grant (ADDED). Reconnect,
  the changed-grant recovery and its wait, eligibility, Workspace configuration, and the Workspace shadow rule are
  modified for owner-scoped servers.
- `credential-store`: owner Credential visibility, the key-id aggregate, the purge, login rows, and the header row
  (ADDED). The grant row key, the grant generation, key rotation, and the offline re-encryption report are modified.
- `instance-config`: `mcpOwnerServers.allowCalls` (ADDED). The permission and offered-tool requirements name the implicit
  allow and the offer of owner-declared servers.
- `tool-call-permissions`: the implicit allow with the reason `owner_server_allow` (three modified requirements).
- `tool-calling`: name collisions with owner-declared servers, and no shadow by a Workspace OAuth entry. The availability
  record and reminder name an owner-scoped server in `auth` that has no tool id yet (three modified requirements).
- `context-injection`: the MCP login card is a declared display-only part (ADDED).
- `remote-machines`: the Machine reports, and does not open, a Workspace entry with `oauth` (one modified requirement).
- `permission-modes`: a `read-only` attempt also has no declaration of an owner-declared server (one modified
  requirement, found by a conflict check of the shipped scenario "A read-only turn keeps the prompt prefix").

`credential-refresh` and `search-projection` are unchanged. The refresh rules apply to owner grants by reference. The
login card follows the display-only path of the step-cap notice. The search projection indexes text parts only, through
`visibleMessageText` in `apps/api/src/chats/conversation-evidence.ts`, so it never reads a login card.

## Impact

- API: `apps/api/src/mcp/` (owner login, Connect, binding, hub-opened entries, owner client sets, the login notice),
  `apps/api/src/credential-store/` (owner lane, purge, header codec), `apps/api/src/db/schema/` (four migrations),
  instance configuration (`mcpOwnerServers.allowCalls`), and permission reasons.
- Dependency: `tldts` 7.4.6 becomes a direct dependency of `apps/api` through the catalog, for the Public Suffix List. The
  lockfile already resolves that version under `jsdom`, so no new package enters it (design D12).
- Machine wire and daemon: `packages/machine-protocol`, `crates/machine-protocol`, `crates/machine-mcp`,
  `packages/mcp-workspace`.
- Web: the owner branch of the callback page, the entry-result Connect and Confirm, the Settings section "MCP servers", and
  the login notice.
- Docs: the operator MCP and permissions pages, a reference page for Settings servers, the threat model, the glossary, and
  `.changeset/add-owner-mcp-oauth.md`, each in the layer that ships the behavior.
- Security: owner Credentials (grants and header values) on the owner lane, owner login and binding tables, new hub egress
  for Workspace and owner URLs, and an operator switch that trusts declared tools. `design.md` states the threats, and
  `tasks.md` names the negative isolation tests.

## Non-goals

Owner-declared stdio servers, OAuth for stdio servers, OAuth for servers that only a Machine network reaches, org-unit
grants, per-owner grants on operator servers, device grant, loopback callback mode, and any use of an owner Credential by a
schedule, a monitor, or an automation.

## Assumptions

- The field names `oauth`, `mcpOwnerServers.allowCalls`, and the declaration fields are provisional, as OQ7 and OQ11 of the
  archived change say.
- The Machine daemon and the hub ship from one tree, so the new wire fields need no version negotiation.
- Pre-launch rules apply: no compatibility paths.
- #2335 has no cutover sub-issues. The last layer closes it.

## Open questions

Leo decided the scope on 2026-12-19 (L1 to L6), after the self-review (L7 to L9), and on the open questions (L10 to
L12). The design lists thirteen choices of this proposal (S1 to S13). L7, L9, and L10 to L12 close OQ14, OQ16, OQ17, and
OQ22 to OQ28. OQ15 and OQ18 to OQ21 stay open, each with a recommended answer. None blocks the proposal review.

The stack is in `tasks.md`. No implementation branch exists before Leo approves the proposal.

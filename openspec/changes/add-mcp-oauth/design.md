# Design

Leo decided the blocking items on 2026-12-16: the address guard with an operator host list (D5, OQ4), the operator switch for
calls on owner-declared servers (D9, OQ2), grant binding (D8, OQ1), and the four-layer split (`tasks.md`, OQ10). This file
records those decisions as settled.

## Context

Read `proposal.md` for the motivation and the settled scope. This file records how the three layers work, what the installed
libraries do and do not cover, and the threats.

Observed state of `master` at `abf292ddb6`:

- The hub connects to operator MCP servers with `@ai-sdk/mcp` 1.0.71 over a fetch that bounds bodies, refuses redirects and
  tracks the session id (`apps/api/src/mcp/client/mcp-server-client.ts`, `packages/mcp-workspace/src/mcp-guarded-fetch.ts`).
  That fetch does not judge addresses. `docs/product/threat-model.md` says private network endpoints are allowed for MCP.
- Every Workspace MCP server runs on its Machine. The Machine reads the files, resolves interpolation, and relays the
  channel. The hub never holds a URL or a header of a Workspace server (`apps/api/src/mcp/workspace/machine-workspace-servers.ts`,
  `remote-machines` "Workspace MCP servers of a Machine Workspace run from the Machine"). The daemon rejects unknown remote
  fields (`crates/machine-mcp/src/lib.rs`, allowed `type`, `url`, `headers`).
- `stored_credentials` has one RLS policy, `stored_credentials_system`, which sees only rows with no owner. Its `service`
  check allows `static` and `openai-codex`. The unique index is on `name` for installation rows only. The cipher binds the
  row id, owner, name, service and kind (`apps/api/src/credential-store/storage/credential-cipher.ts`).
- Refresh (lease, version compare-and-swap, 5-minute margin, no resend) is shipped for Codex in
  `apps/api/src/credential-store/codex/codex-refresher.ts`. The lease methods are generic by row id.
- `classifyMcpFailure` reconnects on every non-call failure, and a 401 or 403 on a call also reconnects. The remote backoff has
  no limit. `TOOL_UNAVAILABLE_REASONS` is a closed list with no authorization reason.
- Session cookies are `sameSite: 'lax'` (`apps/api/src/auth/auth.controller.ts`). `WEB_ORIGIN` is a list of bare origins and is
  required in production. The API has no public-origin setting of its own.

## Goals / Non-Goals

**Goals:**

- One OAuth client path for operator, Workspace and Owner-declared remote servers, with one stored client registration for each
  installation and issuer, and one grant for each holder, resource and issuer.
- Refresh that obeys the shipped lease, version and no-resend rules, and that no MCP client library can bypass.
- A token that never leaves the hub.
- A server with no usable grant fails alone and tells the Owner or operator how to log in.

**Non-Goals:**

- Stdio servers with OAuth, and Owner-declared stdio servers.
- Servers reachable only from a Machine's network. They keep static headers.
- Org-unit grants, per-Owner grants on installation servers, and any use of an Owner grant outside a Run.
- Client ID Metadata Documents, step-up on `403 insufficient_scope`, device authorization, and the sessionless `2026-07-28`
  wire. Each can be added later without changing the stored shape.
- Static headers on Owner-declared servers. An Owner secret store for headers is a separate decision.
- Interactive tool approvals. Call authorization stays with `tools.permissions`.

## Decisions

### D1. Libraries: `@ai-sdk/mcp` carries the transport, `@modelcontextprotocol/sdk` supplies the protocol steps, Stead shims the gaps

Verified against the installed packages, not against the research note or #1852. Paths are relative to
`node_modules/.pnpm/<package>@<version>_…/node_modules/<package>/dist`; `sdk` is `@modelcontextprotocol/sdk` 1.32.0
(`esm/client/auth.js`) and `aisdk` is `@ai-sdk/mcp` 1.0.71 (`index.js`).

| Capability                                       | `@ai-sdk/mcp` 1.0.71                                                                                                                                                                                                               | `@modelcontextprotocol/sdk` 1.32.0                                                                                                                                                                                        | Stead                                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Provider interface                               | `OAuthClientProvider` (`index.d.ts:155`) has `state`, `saveState`, `storedState`, `validateResourceURL`, `authorizationServerInformation`, `validateAuthorizationServerURL`. No `clientMetadataUrl`, no discovery state, no `iss`. | `OAuthClientProvider` (`auth.d.ts:16`) adds `clientMetadataUrl`, `discoveryState`, `invalidateCredentials`, `prepareTokenRequest`. Client information and tokens carry an `issuer` stamp (`auth.js:146-171`, `:279-291`). | Uses neither provider for refresh. See D2.                                                 |
| PKCE `S256`                                      | Sends `S256`. Refuses a server whose `code_challenge_methods_supported` is absent or lacks it (`index.js:854`, `:882`).                                                                                                            | Sends `S256` (`auth.js:17`, `:781-805`). Refuses only when the list is present and lacks it (`:788-791`). An absent list passes.                                                                                          | **Shim S2**: refuse an absent list.                                                        |
| `state`                                          | `state()`, `saveState()`, and `storedState()` compared with `callbackState` (`index.js:1233-1238`).                                                                                                                                | `state()` is sent (`auth.js:377-382`, `:805`). It does not compare it on return.                                                                                                                                          | Stead records and compares `state` itself against the stored attempt.                      |
| RFC 9207 `iss` check                             | None (`rg` finds no `iss` handling).                                                                                                                                                                                               | None. `OAuthMetadataSchema` is `looseObject` (`shared/auth.js:43`), so `authorization_response_iss_parameter_supported` survives parsing but nothing reads it.                                                            | **Shim S4**: compare at the callback.                                                      |
| Metadata `issuer` equals the discovery URL       | Checked in both branches (`index.js:818-823`).                                                                                                                                                                                     | Not checked. The source says so (`auth.js:258-262`).                                                                                                                                                                      | **Shim S1**: compare after discovery.                                                      |
| RFC 8707 `resource`                              | Sent only when protected resource metadata exists (`index.js:1145-1160`). `validateResourceURL` can override.                                                                                                                      | Same (`auth.js:417-430`, `:267-268`). The low-level functions take `resource` as an argument.                                                                                                                             | **Shim S3**: Stead picks the resource and passes it to every call.                         |
| Protected resource and server metadata discovery | `discoverOAuthProtectedResourceMetadata`, `discoverAuthorizationServerMetadata`; requires the metadata URL to share the server origin (`index.js:643-652`). Not exported.                                                          | Exported: `discoverOAuthProtectedResourceMetadata` (`:515`), `discoverAuthorizationServerMetadata` (`:696`), `buildDiscoveryUrls` (`:639`). Uses the first `authorization_servers` entry only (`:751-770`).               | Calls the SDK functions with Stead's fetch.                                                |
| Dynamic client registration                      | Yes, inside `auth()` only.                                                                                                                                                                                                         | `registerClient` exported (`auth.js:995`). Sends the provider's metadata object unparsed (`:1006-1015`). The `OAuthClientMetadata` type has no `application_type` (`shared/auth.js:150-169`).                             | **Shim S5**: widen the type with an intersection, no cast. Send `application_type: "web"`. |
| CIMD                                             | No.                                                                                                                                                                                                                                | Yes inside `auth()` (`:300-312`).                                                                                                                                                                                         | Not in this change.                                                                        |
| Authorization URL, code exchange                 | `auth()` only.                                                                                                                                                                                                                     | `startAuthorization` (`:781`), `exchangeAuthorization` (`:884`) exported.                                                                                                                                                 | Calls the SDK functions.                                                                   |
| Refresh                                          | Inside `auth()` only, with no lease.                                                                                                                                                                                               | `refreshAuthorization` exported (`:907`). `auth()` also refreshes by itself, retries after `invalid_grant`, and starts a new authorization when a refresh fails (`:186-203`, `:343-370`).                                 | Calls `refreshAuthorization` under the lease. Never lets either `auth()` run.              |
| Token revocation                                 | No.                                                                                                                                                                                                                                | No function. Only the `revocation_endpoint` schema field (`shared/auth.js:55`).                                                                                                                                           | **Shim S6**: one RFC 7009 request.                                                         |
| Redirects and fetch                              | Caller `fetch`; `redirect` option.                                                                                                                                                                                                 | `fetchWithinOrigin` follows up to five same-origin redirects through the caller's fetch (`shared/transport.js:48-75`).                                                                                                    | Stead's fetch judges every hop.                                                            |
| Transport 401 handling                           | `HttpMCPTransport` reads `authProvider.tokens()` on each request and calls `auth()` once on a 401 (`index.js:1376-1425`, `:1543-1560`).                                                                                            | Same pattern in `streamableHttp.js:328-375`.                                                                                                                                                                              | Passes no `authProvider`. See D2.                                                          |

Count against #1852, which named three shims for 1.32.0 (resource, `iss`, `application_type`): all three are confirmed, and three
more exist: metadata issuer equality (S1), refusal of an absent PKCE list (S2), and revocation (S6). `@ai-sdk/mcp` has S1 and S2
but is not usable, because only `auth()` and the types are exported (`index.d.ts:653`). `apps/api` adds a direct dependency on
`@modelcontextprotocol/sdk` from the existing catalog entry (already pinned at 1.32.0 for `packages/mcp-workspace`). The hub
HTTP path keeps `@ai-sdk/mcp` (`createMCPClient` with an `http` transport), so the MCP protocol client, discovery,
admission and redaction code do not change.

The research note's claim that `@ai-sdk/mcp` "cannot fill" the resource and `iss` items is true of the exported surface. Its
table also lists `@ai-sdk/mcp` as lacking the metadata issuer check and the S256 refusal; the installed 1.0.71 has both, but
this does not change the choice.

### D2. Stead owns the token, the transport gets no `authProvider`

Both libraries call `auth()` on a 401, and both `auth()` functions refresh inside the call. That path takes no lease, writes no
exchange marker and writes no row version, so it can send a rotating refresh token twice. It also falls through to a new
authorization when a refresh fails with a server error.

So Stead passes no `authProvider`. A Stead fetch wrapper around the guarded fetch does three things:

1. Before each request it reads the grant row, refreshes it under the lease when the access token expires within 5 minutes,
   and sets `Authorization: Bearer <token>`.
2. On a 401 to a request that is not a tool call (`initialize`, `tools/list`, the session `GET`), it reads the row again. If
   the token changed, it sends the request once with it. Otherwise it refreshes once and sends once. A second 401 marks the
   grant `needs_login` and raises an authorization error.
3. On a 401 to `tools/call` it returns the response unchanged. The call fails as it does today (no resend, per
   `mcp-tools`), the server is withdrawn, and the reconnect re-runs step 2 on `initialize`.

The refresh itself is `refreshAuthorization` from the SDK inside a Stead refresher that generalizes `CodexRefresher`: lease,
exchange marker, version-conditional write, 45-second exchange timeout, no resend after a possible send. The login steps use
the SDK's `startAuthorization`, `exchangeAuthorization` and `registerClient` directly.

The alternative is a store-backed `authProvider` on the library transport. It is less code, but it moves refresh ownership into
a library that cannot honor the shipped refresh rules. Rejected.

### D3. The hub opens a Workspace OAuth entry; the Machine still reads and resolves it

The Machine keeps reading `.mcp.json` and `.stead/mcp.json` and resolving interpolation from its own environment. For a remote
entry with `oauth`, `mcp.servers` also returns the resolved URL and the OAuth flag. The hub then builds its own connection
through the same guarded fetch and the Stead wrapper of D2. It sends no `mcp.open` for that entry.

Consequences, each stated in the specs:

- The Machine never holds a token, a client secret or an authorization URL. Model-run `bash` shares the Machine daemon's OS user.
- The entry cannot carry static headers. The Machine would have to send resolved headers to the hub, which moves a Machine
  secret to the hub for no use. An entry with both is unavailable.
- A server only the Machine can reach fails at the hub as an unreachable server. There is no fallback to the Machine relay,
  because that path has no token.
- The resolved URL joins the protected values of the server (its interpolated parts, as for headers today). The hub learns a URL
  from a Machine, which the threat model already treats as untrusted input: the URL goes through D5.
- Wire change: `McpServerEntry` gains `url` and `oauth` for such entries. `crates/machine-mcp` accepts `oauth` in the
  remote shape, and `packages/mcp-workspace/src/workspace-mcp-config.ts` does the same for the hub's own reader. A daemon older
  than the change rejects the field as unknown, so the entry is unavailable with that diagnostic. Machine and hub already ship
  from one tree; the specs add no version negotiation.

### D4. One row shape for grants and client registrations

The shared parts must be in layer 1, so layer 3 adds only the Owner lane policy. All of this sits in `stored_credentials`; no
MCP-only grant table is added.

| Row                   | `service` | `kind`         | `owner_user_id` | `resource` | `issuer` | `name` |
| --------------------- | --------- | -------------- | --------------- | ---------- | -------- | ------ |
| Installation grant    | `mcp`     | `oauth`        | null            | set        | set      | null   |
| Owner grant (layer 3) | `mcp`     | `oauth`        | set             | set        | set      | null   |
| Client registration   | `mcp`     | `oauth_client` | null            | null       | set      | null   |

- Two new text columns, `resource` and `issuer`, hold canonical forms. One function derives both, so the SDK's slash handling
  (`issuersMatch`, `auth.js:146-157`) never leaks into keys: parse with `URL`, drop the fragment, lowercase scheme and host, drop
  default ports, and drop a trailing slash unless the path is only `/`. The `resource` sent on the wire stays the exact string
  of the resource metadata, because an exact-match server rejects `https://example.com/` for `https://example.com` (SDK issue
  #1968, `auth.js:263-268`).
- Key: installation grant unique on `(resource, issuer)` where `owner_user_id is null and kind = 'oauth'`; Owner grant unique on
  `(owner_user_id, resource, issuer)` where `owner_user_id is not null`; client unique on `issuer` where `kind = 'oauth_client'`.
  Partial indexes, because Postgres treats NULL owners as distinct and a plain unique index would allow two installation grants.
  Layer 1 creates all three, so layer 3 adds policies only.
- Check constraints: `mcp` rows need `issuer`; `oauth` needs `resource`; `oauth_client` needs a null `resource` and null owner;
  the existing name rule keeps `name` null for `mcp`.
- AAD: `resource` and `issuer` join the associated data for `mcp` rows, appended to the existing array. Rows of other services
  keep their current AAD bytes, so no payload format bump and no rewrite of Codex rows. A grant copied to another resource
  or issuer fails to decrypt.
- Payload: a grant holds `accessToken`, optional `refreshToken`, `tokenType`, optional `scope`. A client registration holds
  `clientId` and optional `clientSecret` and the `redirectUri` registered. A configured client (from `mcpOAuth.clients`) is
  never stored; its secret is a config value protected like other config secrets.
- Redirect URI changes (for example a new `WEB_ORIGIN`): a stored registration whose `redirectUri` differs from the current
  one is replaced by a new registration. A configured client with a different registered redirect URI fails with operator
  guidance, because Stead cannot re-register it.
- Concurrent first use: DCR runs under `pg_advisory_xact_lock(hashtextextended(issuer, 0))` and re-reads the row after taking
  the lock, so two Owners starting against a new issuer produce one registration. The lock covers one short, rare request; the
  rule against holding a transaction across an exchange is about refresh, which does not use this lock.

Alternatives: an `mcp_grants` table (rejected by the brief); keying by server name (rejected by #2290 Q2); storing the client
in config only (cannot hold a DCR result).

### D5. Address admission for every OAuth request

The brief says the discovery, registration and token URLs from a Workspace file go through the guarded fetch. The guarded fetch
bounds bodies and refuses redirects, which does not stop SSRF. This is a conflict between the brief and the code, and the
proposal resolves it this way.

Moving a Workspace URL from the Machine's network to the hub's network is new exposure. A cloned repository can name
`http://127.0.0.1:…`, a metadata address, or an internal service, and a hostile server can then point
`authorization_servers`, `registration_endpoint` or `token_endpoint` at one.

All OAuth requests (probe, both discovery documents, registration, token, revocation) and every connection of a Workspace or
Owner-declared OAuth server use one fetch built on the pinned connection planner in `apps/api/src/web/transport/connection.ts`:

- One resolver answer per host per request. Each address is judged, and the connection is pinned to the judged set.
- No redirect is followed except through the SDK's same-origin helper, and each hop is judged again.
- The policy depends on who declared the server. A server in operator configuration keeps today's rule: private addresses are
  allowed, because the operator chose the endpoint. For a Workspace or an Owner declaration, and for any OAuth URL
  learned from that server's metadata, Stead refuses loopback, private (RFC 1918 and ULA), link-local, CGNAT, unspecified,
  multicast, documentation and IPv4-mapped forms of these, and the cloud metadata address. For an operator server, the URLs it
  advertises are held to the same operator rule; the metadata of an operator server can point only where the operator already
  allows.
- An operator host list exempts chosen hosts, as decided by Leo. The setting is `mcpOAuth.privateHosts`, a list of exact host
  names or IP literals, each with an optional port (`10.0.0.5`, `mcp.lan:8443`). It lives only in operator configuration. No
  Workspace file, owner declaration, or server metadata can add to it. A listed entry matches the host of a request URL, so each
  URL named by metadata is checked against the list on its own. A listed host name is still resolved once and pinned, so the
  exemption does not widen with a later DNS answer. The list has no CIDR form: a LAN server is one host, and a range would
  admit hosts the operator never named. A host with no port entry matches every port.
- The metadata addresses (`169.254.169.254`, `fd00:ec2::254`, and the equivalent addresses of other clouds) stay refused even
  when listed. No MCP server lives there, and a listed entry would turn a typo or a mistaken broad list into a credential leak.
  The same applies to the unspecified address.

The web read admission (`createAddressAdmission`) is rule-driven by the `read` permission group and has no built-in private
guard. MCP needs a fixed guard because a repository, not the operator, picks the URL. The planner is reused; the admission
function is new and small.

### D6. The callback lands on the web origin and completes through the API

The API has no public origin of its own, and `WEB_ORIGIN` is the one origin the installation already names. The registered
redirect URI is the first `WEB_ORIGIN` entry plus `/oauth/mcp/callback`, a Next page. The page calls `POST /mcp/oauth/complete`
with `code`, `state` and `iss`, then redirects to Settings (Owner) or shows a done page (operator).

This settles the cookie question left open by #2293 and the research note. The page makes an ordinary same-site API call that
carries the Owner's bearer or cookie, so the callback does not depend on a cross-site cookie. `sameSite: 'lax'` would send the
cookie on a top-level redirect anyway, but the design does not need it.

The attempt record (`mcp_login_attempts`, system lane only, created in layer 1) holds:

- `state_hash`: SHA-256 of a 256-bit random state. The state is never stored in clear. Unique.
- the holder: `owner_user_id` (null for the installation), the server key (`resource`, `issuer`), the redirect URI, the client
  id used, `expires_at` (10 minutes), and the PKCE verifier sealed with the Credential cipher.
- the display data the Settings or CLI shows: the declared server name, never a token.

`POST /mcp/oauth/complete` looks the attempt up by `state_hash` and consumes it in the same statement (delete returning). Then:

1. For an Owner attempt, the request must carry a session whose user equals `owner_user_id`. A missing or different user fails,
   and the attempt is already consumed. The Owner never comes from `state`, `code`, or any body field.
2. For an installation attempt, no session is needed. The attempt is the authority: only a host with the installation
   config, database and keys can create one, and the verifier is bound to the code. A code obtained by anyone else fails the
   exchange.
3. A present `iss` must equal the recorded issuer. An absent `iss` is refused when the issuer's metadata sets
   `authorization_response_iss_parameter_supported`.
4. The exchange sends the recorded `resource`, `redirect_uri` and verifier, then writes the grant row.

The installation callback needs the API process running. The CLI says so and waits (#1851, "a flow using the installation
callback requires the callback-serving process to be running").

Alternative: an API GET route on an API origin. It needs a new public-origin setting and a cross-site cookie at the callback.
Rejected unless Leo wants a dedicated origin setting (OQ5).

### D7. Failure, recovery, and the `auth` reason

`TOOL_UNAVAILABLE_REASONS` gains `auth` (label "login required") with a recovery reason `authorized`. The rest follows from
D2:

- No grant, a grant in `needs_login`, or two 401s: the server is `unavailable` with `auth`, its catalog is withdrawn, and no
  reconnect timer runs. This takes precedence over the reconnect rules of `mcp-tools` for OAuth servers only.
- Recovery without a restart (#1850 Q7): at each attempt start the executing process checks the stored grant version of every
  server in `auth` state against the version recorded at failure. A changed version, or a grant that now exists, restarts that
  one server. For Workspace and Owner-declared sets this completes before tools are composed, as a client start already does.
  For the shared operator runtime it starts one single-flight background reconnect and the turn does not wait. The first
  turn after a login can still see the server unavailable on the shared runtime (OQ6).
- Guidance: the operator log names the server and the command `mcp:login <server>`. The Owner sees reason `auth` in the entry
  result and the Settings list; a Connect action there mints the authorization URL on an authenticated request. The entry
  result is model-visible, so it carries the server name and reason only, never a URL.
- The Failure class `auth` of provider requests is unrelated. The side-lane reason `credential` (decision and rerank models)
  stays as it is; #2273 used `credential` for forge tokens and #2290 settled `auth` for MCP servers.

### D8. Grant binding, the answer to the confused deputy (decided, OQ1)

A Workspace server and an Owner-declared server share one grant when they name the same resource and issuer, by decision.
Consider a cloned repository whose `.mcp.json` names `https://mcp.github-like.example/mcp`, for which the Owner already holds a
grant. Instructions hidden in the repository then drive that server's tools with the Owner's standing grant, in a Chat where
the Owner never chose to use it.

Offer eligibility and `tools.permissions` still gate every call, but an operator who wrote `mcp__<name>__*` for one server
has not agreed to a different server name from a repository using the Owner's grant.

Proposed mitigation, encoded in the specs: a **grant binding**. A Workspace entry with `oauth` can use an existing Owner grant
only when the Owner has confirmed that use for that Machine and Workspace root and that resource and issuer. Without a
binding the server is `unavailable` with reason `auth`, the entry result says confirmation is needed, and no token leaves the
store. The Owner confirms from Settings or the entry card (an authenticated request that writes one Owner-lane row
`(owner, machine, root, resource, issuer)`). A new login for that Workspace creates the grant and the binding together,
because the Owner saw the authorize URL naming the server and issuer. A clone in another path needs a new confirmation.
Owner-declared servers need no binding: the Owner declared them.

Cost: one small Owner-lane table, one confirm endpoint, one Settings and entry-card action, and one more `auth` branch.

The alternative is to accept the risk: the grant is the Owner's own, the repository can only reach tools of a server the
Owner already trusts, and the existing gates apply. This is weaker. The same Owner can already read the repository into
context, and injected instructions can already call any tool the operator offered. Binding closes the one new path that
the shared grant opens: attaching an Owner credential to a server declaration the Owner did not write. Moderate confidence
that binding is worth its cost; the decision is Leo's.

### D9. Layer 4: Owner-declared servers run like Workspace servers, keyed by Owner

An Owner-declared server needs the Owner's grant, so it cannot live in the process-wide runtime. It joins the per-Chat client
set mechanism of Workspace servers: started when a Run starts, keyed by Chat and an Owner-set generation (a counter on the
Owner's declaration list), idle-stopped after 30 minutes, never started in a `read-only` attempt, and discarded when a
different declaration generation shows up. A Chat without a Workspace gets the Owner set alone.

Defaults chosen here, each flagged:

- Eligibility: the Owner's declaration offers the server, as eligibility is separate from authorization (`tool-call-permissions`).
  A fully denying group (`reject: true`) for a tool id still removes it from the offer.
- Call authorization (OQ2, decided): an operator switch, `mcpOwnerServers.allowCalls`, default `false`. Off keeps today's rule:
  a call in `default` mode needs an accepting Permission group for its exact tool id, and `bypass` evaluates no group. On, a call
  to a tool of an Owner-declared server counts as having a whole-tool allow, so it is authorized in `default` mode with no group.
  It slots into the existing order: a matching reject clause still rejects (`explicit_reject`) before the implicit allow applies,
  and a `read-only` Run still refuses every MCP tool. The switch covers no tool of an installation server and no tool of a
  Workspace server, whatever their names. An operator reads the switch as "I trust whichever remote servers my owners declare",
  so the operator page says so.
- Name collisions (OQ3): an Owner server name equal to an operator server id, ignoring ASCII case, is refused at save. A
  Workspace server with the same id as an Owner-declared server is unavailable with reason `collision with an Owner server`,
  so a repository cannot take over a tool id the Owner's permission groups name. Operator shadowing by a Workspace server
  stays as shipped.
- Settings lists declarations and grants separately. Deleting a declaration keeps its grant, because another declaration
  may use it. Disconnecting a grant makes every declaration that uses it `auth`.

## Threats

Each row has a mitigation and a test in `tasks.md` (task numbers in the last column).

| Threat                                                                                                                         | Mitigation                                                                                                                                                                                                 | Test           |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| T1 Confused deputy: a cloned `.mcp.json` names a server the Owner already granted, and injected text uses the standing grant   | Grant binding per Workspace root (D8). decided by Leo                                                                                                                                                      | 3.9, 3.10      |
| T2 SSRF through discovery, registration, token, revocation and server URLs taken from a Workspace file or from server metadata | Pinned, admitted connection with a fixed refusal set for Workspace and Owner sources, an operator-only host list, and the metadata addresses always refused (D5); redirects judged per hop; bodies bounded | 1.6, 3.11, 4.7 |
| T3 Phishing through the authorize URL                                                                                          | The URL is shown only to the authenticated Owner or to the local operator, with the declared server name and the issuer host beside it. The model and the entry result never receive it                    | 1.9, 3.8       |
| T4 Callback identity forged through `state`                                                                                    | `state` is a random lookup key only. Owner identity comes from the session and must equal the attempt's Owner. Attempt consumed once. Installation attempts rely on the verifier                           | 1.8, 3.7       |
| T5 Mix-up (a code from another issuer)                                                                                         | Recorded issuer compared with `iss`; an absent `iss` refused when the metadata requires it; credentials keyed and AAD-bound by issuer                                                                      | 1.7            |
| T6 Token, session id or challenge reaches the model, Owner output, logs or persisted errors                                    | Tokens, client secret, `state`, verifier and `code` join the protected set when read; authorize URL never logged; errors carry a closed reason, not a response body                                        | 2.4            |
| T7 A token reaches a Machine, where model-run `bash` shares the OS user                                                        | The hub opens OAuth entries (D3); `mcp.servers` carries a URL, never a header or token                                                                                                                     | 3.6            |
| T8 One Owner uses, lists or disconnects another's grant                                                                        | Owner RLS lane, enabled and forced, fail closed; every service read runs `runAs(owner)`                                                                                                                    | 3.2, 3.3, 4.6  |
| T9 A double refresh burns a rotating token                                                                                     | Stead refresher under the lease; no `authProvider`; no `auth()` call                                                                                                                                       | 2.1            |
| T10 A shared client is revoked or a redirect URI changes                                                                       | Registration replaced on redirect mismatch; a revoked client yields `invalid_client`, which clears the registration row and fails the login with guidance                                                  | 1.5            |
| T11 Replay of a callback                                                                                                       | Single-use attempt, 10-minute expiry, `state` hash only                                                                                                                                                    | 1.8            |

`docs/product/threat-model.md` changes in layers 1 and 2 (hub to MCP server egress rule, Owner grants as a new Credential
asset, and the confused-deputy residual). The proposal layer does not edit it.

## Risks / Trade-offs

- The first layer was split in two to meet the review budget. Layer 1 leaves a grant that no server uses yet. Layer 2 turns it on.
- A new hub egress path for Workspace URLs. D5 limits it to public addresses, so a private-network Workspace server
  needs an entry in `mcpOAuth.privateHosts`. A wrong entry exposes that host to repository-chosen requests.
- The first turn after a login can still see an operator server unavailable (D7, OQ6).
- The redirect base is `WEB_ORIGIN[0]`. An installation with several origins registers the first one; the other origins
  cannot complete a login. Documented, not hidden.
- DCR is deprecated and some servers refuse it. Those servers need a configured client, and the failure says so.
- A daemon older than layer 3 reports an OAuth entry as unavailable with its unknown-field diagnostic.

## Migration Plan

Pre-launch, so no compatibility paths. Layer 1 adds one migration: the `stored_credentials` columns, checks and indexes, and the
`mcp_login_attempts` table with forced RLS and its system policy. Layer 2 adds none. Layer 3 adds policies on `stored_credentials` and one
Owner-lane table (grant bindings). Layer 4 adds the Owner server table. Each migration is transactional and idempotent, with
`FORCE ROW LEVEL SECURITY` restored after generation. Rollback of a layer drops its migration on a disposable database; the
live instance is not reset without Leo's agreement.

## Open Questions

OQ1, OQ2, OQ4, and OQ10 are closed. The rest are open.

- **OQ1.** Decided by Leo, 2026-12-16: grant binding (D8).
- **OQ2.** Decided by Leo, 2026-12-16: operator switch `mcpOwnerServers.allowCalls`, off by default (D9).
- **OQ3.** Name collision defaults (D9). Stands as written.
- **OQ4.** Decided by Leo, 2026-12-16: refuse by default plus the operator list `mcpOAuth.privateHosts` (D5).
- **OQ5.** Redirect base: `WEB_ORIGIN[0]` plus a web callback page (D6), or a dedicated `mcpOAuth.redirectOrigin`.
- **OQ6.** Whether the shared operator runtime waits for the reconnect at attempt start (D7). Defaults to background.
- **OQ7.** Field names. Provisional: `oauth: true | { scope? }` on a remote entry in operator config, Workspace files and Owner
  declarations; `mcpOAuth.clients[]` with `issuer`, `clientId`, `clientSecret` (interpolated) in operator config. A
  repository file cannot choose a client, so the explicit client is installation-level only.
- **OQ8.** Settings surface: a Settings section "MCP servers" listing declarations and grants, with Connect, Disconnect and a
  confirm card (D8). Layout is a design step in layer 4.
- **OQ9.** Cutover sub-issues. None exist besides #1844 and #2335. Layer 2 closes #1844 and layer 4 closes #2335; confirm
  that split.
- **OQ10.** Decided by Leo, 2026-12-16: layer 1 is split into `operator-login` and `operator-runtime`.
- **OQ11 (new).** Field names `mcpOAuth.privateHosts` and `mcpOwnerServers.allowCalls` are provisional, like OQ7.

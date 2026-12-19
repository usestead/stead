# Design

Leo decided the blocking and review items on 2026-12-16, 2026-12-17, 2026-12-18, and 2026-12-19. The decision record below lists them. This file treats them as settled.

## Decision record (Leo, 2026-12-16 to 2026-12-19)

R1 to R4 are Leo's review items, called D1 to D4 in the message of that day. E1 to E5 are his round-2 decisions of the same
day (#2290 comment 7786270224). They are renamed because D1 to D9 below name the decisions of this design.

- **R1.** Loopback callback mode (#1860) is deferred, as a non-goal with a revisit trigger (`proposal.md`). Client ID Metadata
  Documents (CIMD) were deferred first and then restored to `operator-client` (P1 below).
- **P1.** Client order: the configured client, then CIMD when the installation origin is public HTTPS and the authorization
  server advertises `client_id_metadata_document_supported`, then dynamic client registration, else configuration guidance.
  The installation serves one static client metadata document. This reverses the CIMD half of R1. Round 5 adds a condition
  to CIMD (OQ13 below).
- **P2.** An operator entry can name its authorization server for a server with no RFC 9728 metadata. Workspace and
  owner-declared entries cannot.
- **R2.** The startup key check reads only distinct `key_id` values through one aggregate function. It is the single amendment
  to #2273's "re-encrypt is the only exception". `credential:rotate-keys` stays the offline re-encrypt exception that #2273
  already allows. Owner OAuth logins live on the owner RLS lane and complete under the identity of the session. Installation
  logins stay in the installation lane: Leo clarified in E4 that this named the lane, not a database row. The owner
  completion ships in `owner-workspace`.
- **R3.** The CLI holds the completion secret. The callback page of an installation login shows a completion value and sends
  nothing to the API. The waiting `mcp:login` command does the exchange.
- **R4.** Owners see only their own grants. No operator command or endpoint reads an owner grant.
- **E1.** A 401 to the request after a recovery is lost access, as #2273 says. The grant version that the request carried
  gets `needs_login`, and the server gets `auth`. Nothing refreshes or reconnects it again until its grant changes. A first
  401 still gets one recovery. This replaces the earlier rule that a second 401 fails only that request (D2).
- **E2.** At Run attempt start, a server in `auth` whose grant changed reconnects inline, before the tool catalog is built.
  The attempt waits no longer than the connect deadline. On timeout the server stays unavailable for that attempt. This keeps
  the #1850 Q7 promise and closes OQ6 (D7).
- **E3 (revised by Leo on 2026-12-17).** A grant binding names the owner, the Machine, and the Workspace root path, with the
  resource, the issuer, and a digest of the entry (its URL and `oauth` settings). It is the per-Workspace approval of that
  server's use of the owner's grant, as in Claude Code's project approval. It does not use Stead's repository or checkout
  records, which the UI creates. This supersedes the repository form of E3 of 2026-12-16 (D8).
- **E4.** An installation login lives only in the waiting `mcp:login` process. `mcp_oauth_logins` holds owner logins only and
  ships in `owner-workspace` (D6).
- **E5.** Six implementation PRs plus finalize: `operator-egress`, `operator-client`, `operator-login`, `operator-runtime`,
  `owner-workspace`, `owner-servers`, then `finalize`. A layer is split again only if it measures over budget.
  `operator-runtime` closes #1844 and the follow-up change closes #2335. This supersedes the four-layer shape of OQ10.
- **F1 (Leo, 2026-12-17).** Evaluate MCP SDK v2: done, and adopted (G1, G2).
- **G1 (Leo, 2026-12-17).** Pin `@modelcontextprotocol/client` at exactly 2.3.1. Its catalog entry replaces
  `@modelcontextprotocol/sdk`. Leo's rule is a release of x.y.1 or later, never a .0.
- **G2 (Leo, 2026-12-17).** The SDK migration is a separate chore PR from `master` ahead of this stack,
  [#2336](https://github.com/usestead/stead/pull/2336). It swaps the catalog
  entry, moves the `packages/mcp-workspace` imports (`getDefaultEnvironment` to `@modelcontextprotocol/client/stdio`;
  `serializeMessage`, `deserializeMessage` and `JSONRPCMessage` to the package root), and fixes the catalog comment at
  `pnpm-workspace.yaml:86-92`, which says `apps/machine` uses the SDK's HTTP transport although the daemon is Rust. This
  change names that PR as a prerequisite and does not own it.
- **H1 (Leo, 2026-12-17).** Every token endpoint, and every other OAuth URL, needs `https`, with no exception.
  `mcpOAuth.privateHosts` exempts a host from the refusal set of admission, not from TLS. Stead keeps the SDK's
  `assertSecureTokenEndpoint` and adds no shim for it (D5).
- **H2 (Leo, 2026-12-17).** `credential:rotate-keys --purge-missing` deletes every `stored_credentials` row whose `key_id` is
  no longer configured: owner grants, `oauth_client` registrations and installation rows. It matches on `key_id` only,
  decrypts nothing, and returns no column other than the counts for each kind. It is the second narrow system-lane exception,
  beside rotation (D4).
- **H3 (Leo, 2026-12-17).** Keep `mcpOAuth.clientMetadataDocument` (from review round 2) and the `403 insufficient_scope`
  re-authorization (from OpenClaw prior art).
- **Layer split (Leo, 2026-12-17).** `owner-workspace` was estimated at about 4,100 lines, over the review target, so it splits
  along its split point into `owner-grants` and `owner-workspace` (E5 allows a split of an over-budget layer).
- **Stead's choices in round 4 (not decisions by Leo).** The callback page shows the result and links back to the Chat (D6).
  The definition digest is an HMAC with a key derived from the first Credential key (D6). Owner-grant sets reconnect only
  inside an attempt, without a wait except for a changed grant, and their wrapper refuses requests outside an attempt (D2,
  D7). The purge is a dry run unless `--confirm` is given (D4). A binding for an entry that shadows an operator server is
  refused, the binding is checked on each request, and it is unique per digest (D8). Token, registration, and revocation
  requests follow no redirect, and a loopback `WEB_ORIGIN` can use `http` for the redirect URI (D5). The owner login moved
  from `owner-grants` to `owner-workspace`, where a Workspace source exists to call it.
- Earlier decisions of the same day: the address guard with `mcpOAuth.privateHosts` (D5), `mcpOwnerServers.allowCalls` (D9),
  and grant binding (D8).
- **Round 5 (Leo, 2026-12-18).** The resource key keeps its canonical form, and the issuer key is the exact issuer string
  (D4). A registered or configured client uses a redirect URI for each issuer (D6). `invalid_client` at a code exchange
  deletes only the registration that the exchange used (D4). An owner-grant reconnect for a changed grant stops when its
  attempt ends (D7). The `owner_server_allow` exception also modifies `instance-config` (D9). OQ13: the client metadata
  document is used only when the metadata also advertises `authorization_response_iss_parameter_supported` as `true`; else
  Stead registers by DCR with the per-issuer redirect URI (D4, D6). `instance-config` also states the new configuration keys
  and the offer of owner-declared servers.
- **Stead's choices in round 5 (not decisions by Leo).** The issuer segment is the unpadded base64url SHA-256 of the exact
  issuer, `mcp:status` and the configuration guidance show the redirect URI of a configured client, and the completion
  compares the callback path with the recorded redirect URI (D6). The registration key, the registration lock, and the
  `mcpOAuth.clients` match use the exact issuer too (D4). A server leaves `auth` when its changed-grant reconnect starts (D7).
- **Round 6 (Leo, 2026-12-19).** The `auth` record takes the grant row id and `grant_generation` from the same grant
  snapshot that the failed request used, so the grant that request used is no change and a later login is one (D7). An
  owner-grant changed-grant reconnect that an attempt end stopped runs again at each later attempt start, with the same
  30-second wait, until one try connects or fails, and the owner grant stays inside attempts (D7). The omitted-permissions
  rule of `tool-call-permissions` names the `owner_server_allow` exception in `default` mode (D9). Task 3.2 uses the
  issuer-segment redirect URI for registered and configured clients and the bare callback for the CIMD client (D6). An
  owner-login completion deletes its login row in the transaction that writes the grant and the binding, and a binding
  disconnect deletes the matching login rows first, so a disconnect during a login keeps the binding removed (D6, D8). The
  owner-login tests include the full hostile-metadata flow at an honest issuer that sends no `iss` (task 6.4).
  Rejected: scoping a `403 insufficient_scope` recovery hint to the declaration that returned it. The grant is shared by
  key. Every login shows the scope it requests before the URL and names the tokens that only the last challenge added
  (Leo, Q4 of 2026-12-18: show only the challenge scope; `mcp:login` ships it, and round 6 writes it into `mcp-oauth` for
  `mcp:login` and the owner Connect). The issuer decides what to grant. No other spec change.
- **Stead's choices in round 6 (not decisions by Leo).** A completion claims its login row in one statement before it
  sends the code, so a replayed completion sends no code twice, and the final transaction deletes the claimed row. A
  completion that fails after its claim deletes its row. A binding disconnect deletes the login rows of the same entry
  (target, resource, issuer, and definition digest), so another entry at that root keeps its login. The omitted-map
  scenarios of `tool-call-permissions` name `allowCalls` off, and one scenario covers it on.
- **Round 7 (Leo, 2026-12-19).** The change is narrowed to operator-configured servers: task sections 1 to 4 and the
  finalize section, which the layers `operator-egress` to `operator-runtime` built. These move to the follow-up change for
  #2335: owner grants and their lane (the owner policy, the key-id aggregate of R2, rotation of owner rows,
  and `--purge-missing` of H2), owner logins and `mcp_oauth_logins`, hub-opened Workspace OAuth entries (D3), grant binding
  (D8), owner-declared servers and `mcpOwnerServers.allowCalls` (D9), tasks 5 to 7, the `owner-mcp-servers`,
  `tool-call-permissions`, `tool-calling` and `remote-machines` deltas, and the owner and Workspace requirements of
  `mcp-oauth`, `mcp-tools`, `credential-store` and `instance-config`. Their full text stays in this pull request's history at
  commit `b8388c987f`. What the operator layers ship stays: the owner grant unique index of D4, and the `workspace` and
  `owner` sources of the D5 fetch. The registry and the operator connector use the `workspace` source as the set with no
  operator exemption, and the `owner` source has no caller until the follow-up change. Leo also approved the origin rule for
  a registered client (D6, tasks 2.6 and 3.6), which closes a mix-up that the per-issuer redirect URI does not stop. Four review
  findings on `b8388c987f` concern only moved material and carry to the follow-up change unfixed. A grant disconnect needs
  the login-row fence that a binding disconnect has. The rule that an owner-grant server does not discover outside a Run
  attempt needs an exception for the discovery of an explicit owner Connect. The secrecy rule must allow `state` in the
  authorization URL of the requesting owner's Connect response. A Workspace OAuth binding confirmed before the operator adds
  a server with a byte-equal name must be checked again for that collision when it is used, not only when it is confirmed.
- **Round 8 (Leo, 2026-12-19).** For operator-configured servers, the two remaining limits of the origin rule (D6) are
  accepted risks: the relay from X's own authorization endpoint to H, and metadata that names H for both endpoints. Each
  needs the configured server or its named authorization server to be hostile, which the operator chose, and the consent
  page at H names the attacker's client. The case of untrusted metadata from Workspace and owner sources is decided in
  #2335. An installation login records the grant row id and `grant_generation` of its key, or their absence, at its start,
  and its completion writes only while that state holds, so a completion after `mcp:disconnect` inserts nothing. A server
  without a grant runs one bounded discovery before it settles in `auth`. Attempts that overlap a changed-grant reconnect
  share its bounded wait. `credential:rotate-keys` re-encrypts both MCP payload kinds, and status still hides them.

## Context

Read `proposal.md` for the motivation and the settled scope. This file records how the layers work, what the installed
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

- One OAuth client path for operator-configured remote servers, with one client for each installation and issuer
  (configured, the client metadata document, or one stored registration), and one installation grant for each resource and
  issuer. The client path and the row key also fit the owner grants of the follow-up change.
- Refresh that obeys the shipped lease, version and no-resend rules, and that no MCP client library can bypass.
- A token that never leaves the hub.
- A server with no usable grant fails alone and tells the operator how to log in.

**Non-Goals:**

- Stdio servers with OAuth, and owner-declared stdio servers.
- Servers reachable only from a Machine's network. They keep static headers.
- Owner grants, Workspace OAuth entries, and owner-declared servers. They move to the follow-up change for #2335 (round 7).
- Org-unit grants, and per-owner grants on operator servers.
- Loopback callback mode (deferred by Leo, R1 of the record), device authorization, and the sessionless `2026-07-28`
  wire. Each can be added later without changing the stored shape.
- Interactive tool approvals. Call authorization stays with `tools.permissions`.

## Decisions

### D1. Libraries: `@ai-sdk/mcp` carries the transport, `@modelcontextprotocol/client` 2.3.1 supplies the protocol steps, Stead shims the gaps

Verified against the installed `@ai-sdk/mcp` 1.0.71 and the published `@modelcontextprotocol/client` 2.3.1 (G1), not against
the research note or #1852. `aisdk` paths are relative to `node_modules/.pnpm/@ai-sdk+mcp@1.0.71_…/node_modules/@ai-sdk/mcp/dist`
(`index.js`). `client` paths are the sources that the 2.3.1 tarball's source maps carry: `auth.ts` is
`packages/client/src/client/auth.ts`, and `core` names the bundled `@modelcontextprotocol/core` 2.3.1 sources.

| Capability                                       | `@ai-sdk/mcp` 1.0.71                                                                                                                                                                                                               | `@modelcontextprotocol/client` 2.3.1                                                                                                                                                                                                                                                                                                         | Stead                                                                                                                                                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider interface                               | `OAuthClientProvider` (`index.d.ts:155`) has `state`, `saveState`, `storedState`, `validateResourceURL`, `authorizationServerInformation`, `validateAuthorizationServerURL`. No `clientMetadataUrl`, no discovery state, no `iss`. | `OAuthClientProvider` (`auth.ts:248`) adds `clientMetadataUrl` (`:259`). Stored client information and tokens carry an `issuer` stamp (`discardIfIssuerMismatch`, `:134`).                                                                                                                                                                   | Uses neither provider. See D2.                                                                                                                                                                  |
| PKCE `S256`                                      | Sends `S256`. Refuses a server whose `code_challenge_methods_supported` is absent or lacks it (`index.js:854`, `:882`).                                                                                                            | Sends `S256` (`auth.ts:745`). `startAuthorization` refuses only when the list is present and lacks it (`:2104-2109`). An absent list passes.                                                                                                                                                                                                 | **Shim S2**: refuse an absent list.                                                                                                                                                             |
| `state`                                          | `state()`, `saveState()`, and `storedState()` compared with `callbackState` (`index.js:1233-1238`).                                                                                                                                | `startAuthorization` sends `state` (`auth.ts:2126`). It does not compare it on return.                                                                                                                                                                                                                                                       | Stead records and compares `state` itself against the stored login.                                                                                                                             |
| RFC 9207 `iss` check                             | None (`rg` finds no `iss` handling).                                                                                                                                                                                               | `exchangeAuthorization` (`auth.ts:2287`) calls the exported `validateAuthorizationResponseIssuer` (`:591-619`) before it redeems the code (`:2319-2323`), with exact equality. Without `metadata` it compares nothing (`:603-606`). `isIssParameterSupported` (`:587-589`) is `=== true`, so a non-boolean value counts as "not advertised". | **S4 closed by the SDK**: Stead always passes `metadata` and `iss`, and reads `authorization_response_iss_parameter_supported` itself as a strict boolean. A non-boolean value fails the login. |
| Metadata `issuer` equals the discovery URL       | Checked in both branches (`index.js:818-823`).                                                                                                                                                                                     | `discoverAuthorizationServerMetadata` (`auth.ts:1905`) throws `IssuerMismatchError` on a mismatch but accepts a trailing slash on the URL it was given (`:1955-1967`). It returns `undefined` when no candidate answers (`:1974`).                                                                                                           | **Shim S1**: pass the exact string from the resource metadata, then compare `metadata.issuer === asUrl` exactly. An `undefined` result is a failure.                                            |
| RFC 8707 `resource`                              | Sent only when protected resource metadata exists (`index.js:1145-1160`). `validateResourceURL` can override.                                                                                                                      | `selectResourceURL` (`auth.ts:1498`) returns no `resource` without metadata (`:1511-1513`). The low-level functions take `resource` as an argument.                                                                                                                                                                                          | **Shim S3**: Stead picks the resource and passes it to every call.                                                                                                                              |
| Protected resource and server metadata discovery | `discoverOAuthProtectedResourceMetadata`, `discoverAuthorizationServerMetadata`; requires the metadata URL to share the server origin (`index.js:643-652`). Not exported.                                                          | Exported: `discoverOAuthProtectedResourceMetadata` (`auth.ts:1636`), `discoverAuthorizationServerMetadata` (`:1905`), `buildDiscoveryUrls` (`:1824`, with OpenID configuration candidates at `:1837-1870`). `discoverOAuthServerInfo` uses the first `authorization_servers` entry only (`:2040-2041`).                                      | Calls the SDK functions with Stead's fetch. Every candidate URL, the OpenID ones included, goes through D5 admission.                                                                           |
| Dynamic client registration                      | Yes, inside `auth()` only.                                                                                                                                                                                                         | `registerClient` exported (`auth.ts:2519`) and marked `@deprecated` (`:2506-2518`): the `2026-07-28` protocol prefers CIMD, and removal comes no earlier than 2027-07-28. It sends the metadata as given (`:2558`). `OAuthClientMetadata` has `application_type` natively (`resolveClientMetadata`, `:944-952`).                             | **S5 closed by the SDK**: Stead sets `application_type: "web"` on the typed metadata.                                                                                                           |
| CIMD                                             | No.                                                                                                                                                                                                                                | Inside `auth()` only (`auth.ts:1310-1324`). `isHttpsUrl` (`:1477`) needs https and a non-root path.                                                                                                                                                                                                                                          | Passes the document URL as `client_id` to `startAuthorization` and `exchangeAuthorization`. Never calls `auth()`.                                                                               |
| Authorization URL, code exchange                 | `auth()` only.                                                                                                                                                                                                                     | `startAuthorization` (`auth.ts:2078`), `exchangeAuthorization` (`:2287`) exported.                                                                                                                                                                                                                                                           | Calls the SDK functions.                                                                                                                                                                        |
| Token endpoint checks                            | None.                                                                                                                                                                                                                              | `assertSecureTokenEndpoint` (`auth.ts:889-895`) refuses an http token endpoint other than loopback (`:2201`); Stead's `https` rule (D5, H1) refuses loopback too. An HTTP 200 token response with an `error` body throws `OAuthError` (`:2266-2270`).                                                                                        | Uses both. Errors are mapped through `OAuthError` and `OAuthErrorCode` to closed reasons.                                                                                                       |
| Refresh                                          | Inside `auth()` only, with no lease.                                                                                                                                                                                               | `refreshAuthorization` exported (`auth.ts:2350`). `auth()` retries after `invalid_grant` and `invalid_client` (`:1063-1094`), refreshes with no lease (`:1391`), and falls back to a new authorization when a refresh fails (`:1413-1420`, `:1437`).                                                                                         | Calls `refreshAuthorization` under the lease. Never lets either `auth()` run.                                                                                                                   |
| Token revocation                                 | No.                                                                                                                                                                                                                                | No function. Only the exported `OAuthTokenRevocationRequest` type.                                                                                                                                                                                                                                                                           | **Shim S6**: one RFC 7009 request.                                                                                                                                                              |
| Redirects and fetch                              | Caller `fetch`; `redirect` option.                                                                                                                                                                                                 | `fetchWithinOrigin` follows up to five same-origin redirects through the caller's fetch (core `shared/transport.ts:49`, `:78`).                                                                                                                                                                                                              | Stead's fetch judges every hop.                                                                                                                                                                 |
| Transport 401 handling                           | `HttpMCPTransport` (`index.js:1589`) reads `authProvider.tokens()` on each request (`:1623-1628`) and calls `auth()` once on a 401 (`:1638-1653`, `:1707-1713`).                                                                   | `StreamableHTTPClientTransport` re-authorizes through its provider on a 401 (`streamableHttp.ts:610-640`).                                                                                                                                                                                                                                   | Passes no `authProvider`. See D2.                                                                                                                                                               |

Count against #1852, which named three shims for SDK 1.32.0 (resource, `iss`, `application_type`). With 2.3.1, the SDK closes
`iss` (S4) and `application_type` (S5); `resource` (S3) stays Stead's. Stead also keeps three more: the exact metadata issuer
(S1, because the SDK forgives a trailing slash), refusal of an absent PKCE list (S2), and revocation (S6). `@ai-sdk/mcp` is not
usable for these steps, because only `auth()` and the types are exported (`index.d.ts:653`). `apps/api` adds a direct
dependency on `@modelcontextprotocol/client` from the catalog. The catalog swap itself, and the move of the
`packages/mcp-workspace` imports, is the separate chore PR [#2336](https://github.com/usestead/stead/pull/2336) ahead of this stack (G2). The hub HTTP path keeps
`@ai-sdk/mcp` (`createMCPClient` with an `http` transport), so the MCP protocol client, discovery, admission and redaction code
do not change. OpenCode and OpenClaw already use the v2 client, as the prior-art rows for client identity, refresh, and the
operator-named authorization server cite.

Exact comparison and fail-closed discovery. The SDK forgives one trailing slash in the metadata issuer (`auth.ts:1955-1967`)
and in its stored-issuer stamp (`issuersMatch`, `:163-165`). RFC 8414 section 3.3 requires the metadata `issuer` to be
identical to the issuer used for discovery, so Stead adds the one exact comparison of S1. The SDK's `iss` check is already an
exact string comparison, as RFC 9207 section 2.4 requires (RFC text, not repository files; confidence high). The SDK also
swallows a failed protected resource request and falls back to the server origin as the authorization server
(`discoverOAuthServerInfo`, `auth.ts:2042-2056`; `auth()`, `:1172-1185`), and `selectResourceURL` returns no `resource`
without metadata (`:1511-1513`). Stead calls none of these. It calls the individual discovery functions, requires the
metadata, and checks coverage with `checkResourceAllowed` (core `shared/authUtils.ts:35`: same origin, and the server path is
under the resource path) before it uses the metadata `resource`. A server without RFC 9728 metadata is unsupported, except an
operator entry that names its authorization server (P2, below). That is the cost of failing closed. The `resource_metadata`
hint of a 401 `WWW-Authenticate` challenge is a URL from server metadata. It goes through the D5 admission, and each redirect
hop of that request is judged again.

P2, the operator-named authorization server. An operator entry can set `oauth.authorizationServer` to an issuer URL. Stead then
skips the protected resource metadata, uses the exact configured server URL as the `resource`, and fetches the RFC 8414
metadata of the named issuer. The exact issuer comparison (S1), the S256 rule (S2), `https`, and admission all still apply. The
operator chose the server and the issuer, so a wrong issuer fails at the metadata, not silently. Only an operator entry can
set it, so a repository or an owner never chooses who receives the token. OpenCode has the same escape (`configuredDiscovery`, `packages/core/src/mcp/oauth.ts:131-145`).

### D2. Stead owns the token, the transport gets no `authProvider`

Both libraries call `auth()` on a 401, and both `auth()` functions refresh inside the call. In 2.3.1 that path refreshes with
no lease (`auth.ts:1391`), writes no exchange marker and no row version, so it can send a rotating refresh token twice. It
retries after `invalid_grant` (`:1077-1085`), and it falls through to a new authorization when a refresh fails with a server
error (`:1413-1420`). Stead uses only the low-level exports.

So Stead passes no `authProvider`. A Stead fetch wrapper around the guarded fetch does four things:

1. Before each request it reads the grant row, refreshes it under the lease when the access token expires within 5 minutes,
   and sets `Authorization: Bearer <token>`. The refresh uses the token endpoint and client id that the grant records.
2. On a 401 to a request that is not a tool call (`initialize`, `tools/list`, the session `GET`), it reads the row again. If
   the token changed, it sends the request once with it. Otherwise it refreshes once and sends once. A 401 to that second
   send is lost access (E1). The wrapper gives the grant version that the second send carried the state `needs_login`. This
   is `markNeedsLogin`
   (`apps/api/src/credential-store/storage/stored-credential.repository.ts:143-160`), which runs in the system lane. The
   write is conditional on the row version, so a newer version that a login or a peer wrote keeps `active`. The server
   becomes `auth`. The write leaves `grant_generation` as it is, so the attempt-start check of E2, which compares the row id
   and the generation, does not read Stead's own write as a new grant. The shipped `credential-refresh` requirement "An authentication rejection gets one
   Credential recovery" covers language-model requests, where a second 401 fails only that request. The MCP rule is
   stated in `mcp-oauth`, so `credential-refresh` does not change.
3. On a 401 to `tools/call` it returns the response unchanged. The call fails as it does today (no resend, per
   `mcp-tools`), the server is withdrawn, and the reconnect re-runs step 2 on `initialize`.
4. A `403` with `insufficient_scope` starts no refresh. The wrapper records the challenge scope in the grant payload (a
   version-conditional write) and marks that server `auth`. The grant stays. That write keeps `grant_generation`, so it does
   not read as a new grant, and two processes that see the same challenge do not undo each other's `auth` state. The next login requests that scope with `oauth.scope`.
   The write is skipped while a peer holds the refresh lease or an exchange marker, because it would bump the version under
   that exchange, and it matches no row once the version moved on. The store reports such a skipped write, and the wrapper
   then reports no lost access, so the server does not get the reason `auth`: the reconnect or the next request meets the
   challenge again and records the scope.

The wrapper sets `Authorization` only on a request to the origin of the recorded resource. The guarded fetch refuses
redirects, so a hop to another origin carries no header.

The refresh itself is `refreshAuthorization` from the SDK inside a Stead refresher that generalizes `CodexRefresher`: lease,
exchange marker, version-conditional write, 45-second exchange timeout, no resend after a possible send. Every lease, marker,
compare-and-swap and `needs_login` method of `StoredCredentialRepository` runs in `systemTransaction`
(`apps/api/src/credential-store/storage/stored-credential.repository.ts:96-160`, `:207-330`), whose policy sees installation
rows only. An installation grant is such a row, so the refresher and the wrapper's 401 step use these methods as they
are, and the system policy is not widened. The login steps use
the SDK's `startAuthorization`, `exchangeAuthorization` and `registerClient` directly.

The alternative is a store-backed `authProvider` on the library transport. It is less code, but it moves refresh ownership into
a library that cannot honor the shipped refresh rules. Rejected.

### D3, D8 and D9. Moved to the follow-up change

Hub-opened Workspace OAuth entries (D3), grant binding (D8) and owner-declared servers (D9) moved to the follow-up change for #2335
on 2026-12-19 (round 7 of the decision record). Their full text stays in this pull request's history at commit
`b8388c987f`. Their numbers stay reserved, so the other decisions keep their names.

### D4. One row shape for grants and client registrations

The shared parts are in `operator-client`, so the follow-up change adds only the owner lane policy. All of this sits in `stored_credentials`; no
MCP-only grant table is added.

| Row                     | `service` | `kind`         | `owner_user_id` | `resource` | `issuer` | `name` |
| ----------------------- | --------- | -------------- | --------------- | ---------- | -------- | ------ |
| Installation grant      | `mcp`     | `oauth`        | null            | set        | set      | null   |
| Owner grant (follow-up) | `mcp`     | `oauth`        | set             | set        | set      | null   |
| Client registration     | `mcp`     | `oauth_client` | null            | null       | set      | null   |

- Two new text columns, `resource` and `issuer`, hold the key forms. One function derives both, so the SDK's slash handling
  (`issuersMatch`, `auth.ts:163-165`) never leaks into keys. The resource gets a canonical form: parse with `URL`, drop the
  fragment, lowercase scheme and host, drop default ports, and drop a trailing slash unless the path is only `/`. That is
  the canonical server URI of the MCP authorization specification, so `/mcp` and `/mcp/` are one resource by decision. The
  issuer key is the exact issuer string, with no change. RFC 8414 section 3.3 compares an issuer as an exact string, and
  Stead already compares the metadata issuer (S1) and `iss` (RFC 9207) exactly. A canonical issuer key would merge
  `https://auth.example/tenant` and `https://auth.example/tenant/`, two issuers that these checks keep apart, and the
  changed-issuer rule of D7 would not see the change. The client registration key, the registration lock, and the
  `mcpOAuth.clients` match use the same exact issuer. The exact resource stays in the grant payload and is the string sent on
  the wire, because an exact-match server rejects `https://example.com/` for `https://example.com` (SDK issue #1968).
- Key: installation grant unique on `(resource, issuer)` where `service = 'mcp' and kind = 'oauth' and owner_user_id is null`;
  owner grant unique on `(owner_user_id, resource, issuer)` where `service = 'mcp' and kind = 'oauth' and owner_user_id is
  not null`; client unique on `issuer` where `service = 'mcp' and kind = 'oauth_client'`. Each index names `service`, so a row
  of another service can never collide. They are partial indexes because Postgres treats NULL owners as distinct. `operator-client`
  creates all three, so the follow-up change adds policies only. A login for an existing key updates that row under the row-version rule;
  the unique index only stops a second row from a race or a direct insert.
- Check constraints: `mcp` rows need `issuer` and a null `name`; `oauth` needs `resource`; `oauth_client` needs a null
  `resource` and a null owner. The shipped name check requires a name only for `static` and `openai-codex`
  (`stored-credentials.ts:63-64`), so it does not keep `name` null for `mcp`. The new check does.
- Grant generation. `mcp` grant rows get an integer `grant_generation` column. A login for the key changes it; a refresh, a
  `needs_login` write, and a scope write keep it. A disconnect deletes
  the grant row. Recovery (D7) compares the grant row id and this generation, so a refresh by another server that shares the grant is not a change. The cost: a login makes every server in `auth` on
  that grant check again at its next attempt.
- AAD: `resource` and `issuer` join the associated data for `mcp` rows, appended to the existing array. Rows of other services
  keep their current AAD bytes, so no payload format bump and no rewrite of Codex rows. A grant copied to another resource
  or issuer fails to decrypt.
- Payload: a grant holds `accessToken`, optional `refreshToken`, `tokenType`, optional `scope`, the exact `resource` and
  `issuer`, the token endpoint, and the client id of the login. A client registration holds `clientId`, optional
  `clientSecret`, and the `redirectUri` registered. A configured client (from `mcpOAuth.clients`) is never stored; its secret
  is a config value protected like other config secrets. A refresh uses the recorded token endpoint and client id, still
  through admission. The payload and the registration also record the token endpoint authentication method, and a refresh sends it.
- Redirect URI changes (for example a new `WEB_ORIGIN`): a stored registration whose `redirectUri` differs from the current
  one is replaced by a new registration. A configured client with a different registered redirect URI fails with operator
  guidance, because Stead cannot re-register it. The redirect URI derives from the first `WEB_ORIGIN` entry and, for a
  registered or configured client, from the issuer (D6), so a changed installation origin takes the same path. Grants of the
  replaced client follow the replacement rule below (T10).
- Client identity (P1). A configured client wins. Else, when the document is on, the installation origin is public HTTPS, and
  the metadata sets both `client_id_metadata_document_supported` and `authorization_response_iss_parameter_supported` to
  `true`, the client id is the URL of the installation's client metadata document and no row is stored (OQ13, D6). Else Stead registers by DCR. A "public HTTPS origin" is testable: the scheme is `https` and
  the host passes the fixed refusal set of D5 as the hub resolves it, and `mcpOAuth.privateHosts` never makes an origin public.
  If the authorization server cannot fetch the document, its authorization page reports it and Stead does not fall back
  silently. `mcpOAuth.clientMetadataDocument: false` turns the document off for an installation whose origin authorization
  servers cannot fetch (an access proxy, an IP allowlist), and Stead then uses DCR.
- Serving the document (OQ12, closed). The web origin serves it at `/oauth/mcp/client.json`. The API owns the content: a
  `@Public` route builds it from the first `WEB_ORIGIN` entry, the same value that forms the redirect URI, and the web route
  handler fetches it from the API through `getApiUrl()` (`apps/web/lib/api/url.ts:19-31`) and returns it unchanged. Evidence:
  `apps/api` has no public-origin setting of its own and reads `WEB_ORIGIN` (`apps/api/src/app.setup.ts:94-132`), so the API
  cannot serve a document at its own origin. `apps/web` has no `WEB_ORIGIN` (`apps/web/turbo.json:6-11`), and it does not know
  its public origin reliably behind a proxy. Passing the variable to web would add a second source that has to match the first
  one. The request `Host` header is never used. The route needs no proxy carve-out: the proxy matcher skips every path that ends in a file
  extension, `.json` included (`apps/web/proxy.ts:68`). A wrong `WEB_ORIGIN` already breaks sign-in through CORS and the redirect URI, so
  the document adds no new misconfiguration.
- Registration replacement and existing grants. The system lane cannot write an owner row, so no code updates a grant when a
  registration is replaced. A grant keeps the client that issued it, and its refresh uses that client id, token endpoint, and
  authentication method. `selectClientAuthMethod` (`auth.ts:759-771` in the client) honors a recorded method only when the
  metadata lists it or lists none, so Stead passes its own `addClientAuthentication`, which applies the recorded method
  directly (`executeTokenRequest` skips the selection then, `:2212-2223`). The "current
  client" is the one a new login would present: configured, else CIMD, else the stored registration. If a refresh needs a secret
  that Stead no longer holds (a confidential DCR client that a redirect change replaced), Stead sends no refresh and the holder
  of the grant writes `needs_login` under its own lane. A public client keeps refreshing. Adding a configured client or an
  issuer that starts to advertise CIMD changes nothing for existing grants.
- `invalid_client`. A code exchange that returns it fails that login and deletes only the registration that the exchange used:
  the delete is conditional on the row id and the row version that the login recorded at its start. Two pending logins can
  hold one registration C1, and the first rejection can lead a new login to replace it with C2. A late rejection of the
  second C1 exchange then matches no row, and C2 and its secret stay. A refresh that returns `invalid_client` gives only that
  grant `needs_login` and never touches the shared registration, so a client authentication method mismatch cannot clear it
  for every owner.
- Concurrent first use: registration runs under `pg_advisory_xact_lock(hashtextextended(issuer, 0))` and re-reads the row after
  it takes the lock, so two owners starting against a new issuer produce one registration. The registration request is sent
  while the lock is held, so it is bounded: a 15-second request timeout, and a 20-second `lock_timeout` for waiters, who then
  re-read the row or fail the login with a retry message. No other path holds a transaction across an outbound request.

The owner lane, the key-id aggregate of R2, the rotation of owner rows, and `--purge-missing` (H2) move to the follow-up
change with owner grants (round 7).

Alternatives: an `mcp_grants` table (rejected by the brief); keying by server name (rejected by #2290 Q2); storing the client
in config only (cannot hold a DCR result).

### D5. Address admission for every OAuth request

The brief says the discovery, registration and token URLs from a Workspace file go through the guarded fetch. The guarded fetch
bounds bodies and refuses redirects, which does not stop SSRF. This is a conflict between the brief and the code, and the
proposal resolves it this way.

Moving a Workspace URL from the Machine's network to the hub's network is new exposure. A cloned repository can name
`https://127.0.0.1:…`, a metadata address, or an internal service, and a hostile server can then point
`authorization_servers`, `registration_endpoint` or `token_endpoint` at one.

What the planner offers and lacks. `createConnectionPlanner` in `apps/api/src/web/transport/connection.ts` resolves a host
once, judges each address with `AdmitAddress(address, locator)` (`apps/api/src/web/admission.ts:20`), and pins the socket to the judged set with
`pinnedLookup`. It does not fit MCP as is: it sends only `GET`, or `POST` when a body exists (`connection.ts:247`), with a
fixed header set (`:250-255`) and a web-call `FetchDeadline`. MCP needs `DELETE`, the headers `Mcp-Session-Id`,
`MCP-Protocol-Version` and `Last-Event-ID`, long-lived SSE reads, and its own deadlines. So the MCP fetch reuses the resolve,
judge and pin steps and the undici `Agent`, and adds its own dispatch. Those steps reach it through a `web` root file. The
fetch judges the request URL per request: `privateHosts` and operator-host matching read the host and port from the request
URL, never from the `AdmitAddress` locator, which carries the resolved address in place of the host. Task 1.1 of
`operator-egress` is sized with this in mind.

The fetch has two modes. An `oauth-request` (discovery, registration, token, revocation) gets a 10 s header timeout and a
15 s deadline over the whole request, body included, aligned with D4's registration timeout. A `connection` has no header
timeout beyond undici's default and no idle body timeout, because a JSON-response server sends its headers only when a slow
`tools/call` ends and an SSE stream can idle. The caller's signal bounds it. Only a `connection` whose caller allows `http`
may use it, and only on a listed host, with the fixed set still applied. No connection of this change allows it. One pinned
`Agent` serves each host name, and a changed answer closes the previous one.

All OAuth requests (protected resource metadata, authorization server metadata, registration, token, revocation) and every
connection of an OAuth server use that fetch:

- One resolver answer per host per request. Each address is judged, and the connection is pinned to the judged set.
- No redirect is followed except through the SDK's same-origin helper, and each hop is judged again.
- The `resource_metadata` hint of a 401 challenge is a URL from metadata. It gets the rules of its source, and each hop of its
  request is judged.
- The fixed refusal set is one normative list, here, and `mcp-oauth` states its classes. The base ranges follow the cleartext
  rows F5a-F5f of the shipped `read` policy (`docs/product/operator/web-read.md:59-62`), which the repository already
  maintains, and extend them:
  - IPv4: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`,
    `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`, and `192.88.99.0/24` (the deprecated 6to4 relay anycast).
  - IPv6: `::`, `::1`, `fc00::/7`, `fe80::/10`, `fec0::/10` (deprecated site-local), `ff00::/8`, `2001:db8::/32`, `2001::/32` (Teredo, refused whole because its
    embedded address is obfuscated), and `64:ff9b:1::/48` (local-use NAT64, which places its embedded address by prefix length). Both ranges are in the always-refused tier, so a listed host cannot use them.
  - Forms that embed an IPv4 address: IPv4-mapped (`::ffff:0:0/96`), IPv4-compatible, NAT64 `64:ff9b::/96`, and 6to4
    `2002::/16`. Admission judges the embedded IPv4 address, so a NAT64 host for a public address stays reachable on an
    IPv6-only network. The web read note says an HTTPS rule for an IPv4 address does not match its embedded form
    (`web-read.md:267-268`), which is why this list judges the embedded address.
  - Cloud metadata, refused for every source even when listed: AWS `169.254.169.254` and `fd00:ec2::254` (the repository
    list, `web-read.md:62-63`); ECS task metadata `169.254.170.2` and `169.254.0.23` (same list); GCP `169.254.169.254`,
    `fd20:ce::254`, and the name `metadata.google.internal` (docs.cloud.google.com/compute/docs/metadata/overview); Azure
    `169.254.169.254` (learn.microsoft.com/en-us/azure/virtual-machines/instance-metadata-service) and the wire server
    `168.63.129.16` (learn.microsoft.com/en-us/azure/virtual-network/what-is-ip-address-168-63-129-16); Alibaba
    `100.100.100.200` (alibabacloud.com/help/en/ecs/user-guide/view-instance-metadata); Oracle `169.254.169.254` and
    `fd00:c1::a9fe:a9fe` (docs.oracle.com/en-us/iaas/Content/Compute/Tasks/gettingmetadata.htm). Oracle's page does not
    name `192.0.0.192`. It is inside `192.0.0.0/24`, which is already refused.
- Which source gets which rule. A Workspace entry, an owner declaration, and every URL their metadata names get the fixed set.
  An operator server keeps today's allowance for its own URL (the operator chose it). A URL learned from an operator server's
  metadata gets the fixed set unless it has the host and port of the configured server or of its configured `authorizationServer`. The metadata and unspecified addresses are refused
  for every source, including operator servers and listed hosts.
- An operator host list exempts chosen hosts, as decided by Leo. The setting is `mcpOAuth.privateHosts`, a list of exact host
  names or IP literals, each with an optional port (`10.0.0.5`, `mcp.lan:8443`). It lives only in operator configuration. No
  Workspace file, owner declaration, or server metadata can add to it. A listed entry matches the host of a request URL, so
  each URL named by metadata is checked against the list on its own. A listed host name is still resolved once and pinned. The
  list has no CIDR form: a LAN server is one host, and a range would admit hosts the operator never named. A host with no port
  entry matches every port.
- `https` is required for every OAuth URL on every host (H1): the URL of an `oauth` server, discovery, registration, token,
  and revocation. A listed host is exempt from the refusal set, not from TLS. Stead keeps the SDK's
  `assertSecureTokenEndpoint`, and Stead's own rule also refuses the `http` loopback token endpoint that the SDK would allow.
  Every connection of an owner-declared server also gets the fixed set, with `oauth` on or off. A declaration with `oauth`
  off can still use `http` on a listed host, because no OAuth URL and no token is involved.
- Token, registration, and revocation requests follow no redirect. `executeTokenRequest` and `registerClient` go through
  `fetchWithinOrigin` (`auth.ts:2230`), which sends the body again on a same-origin 307 or 308 (core
  `shared/transport.ts:78-100`). The core `fetchLeavingRedirects` (`:71-75`) is not exported from the 2.3.1 root, so
  Stead's fetch turns any 3xx answer to these requests into a failure before the SDK sees it (Stead's choice, round 4).
- The `https` rule covers the configured `authorizationServer` and a `resource_metadata` hint. The redirect URI is Stead's
  own: it needs `https`, except a loopback `WEB_ORIGIN`, which RFC 8252 also allows (Stead's choice, round 4).
- The metadata addresses (`169.254.169.254`, `fd00:ec2::254`, and the equivalent addresses of other clouds) stay refused even
  when listed. No MCP server lives there, and a listed entry would turn a typo or a mistaken broad list into a credential leak.

The web read admission (`createAddressAdmission`) is rule-driven by the `read` permission group and has no built-in private
guard. MCP needs a fixed guard because a repository, not the operator, picks the URL. The admission function is new and small.

In this change only operator servers send requests through the fetch. The `workspace` source also serves as the set with no
operator exemption: the client registry judges whether the installation origin is public with it, and the operator connector
reads grant fingerprints under it. The `owner` source has no caller until the follow-up change.

### D6. The callback lands on the web origin; installation logins complete through the CLI

The API has no public origin of its own, and `WEB_ORIGIN` is the one origin the installation already names. The callback is a
Next page under the first `WEB_ORIGIN` entry. The redirect URI depends on the client:

- A registered or configured client uses `/oauth/mcp/callback/<segment>`. The segment is the unpadded base64url form of the
  SHA-256 of the exact issuer string, so each issuer has its own redirect URI. A registration stores it. For a configured
  client, the operator registers the URI that Stead shows: the configuration guidance and `mcp:status` print it for each
  `mcpOAuth.clients` entry.
- A client metadata document client uses `/oauth/mcp/callback`, the one URI that the static document lists.

The page is the same for every path. It shows one completion value (the `code`, `state`, `iss`, and the path segment encoded
together) that the operator pastes into the waiting `mcp:login` command. It never calls the API and stores nothing. The
`state` of an installation login starts with `i.`. The follow-up change adds an owner branch for an `o.` state, and the
prefix only routes the page.

Mix-up defense. Server metadata is untrusted. An operator chose the server URL, but a hostile or compromised host still
writes the metadata, so every rule below applies to operator servers too. The attack: hostile metadata names an issuer X
that the attacker controls, points `authorization_endpoint` at an honest authorization server H, and points
`registration_endpoint` and `token_endpoint` at the attacker. The registration endpoint answers with the client id that
Stead registered at H, which is not secret. The operator then sees H's real consent page for Stead, H sends a code to
Stead's callback, and Stead sends that code and the PKCE verifier to the attacker's token endpoint. The attacker redeems them
at H with Stead's client id, which needs no secret when that client is public. The `iss` check stops this only when H sends
`iss` or X advertises `authorization_response_iss_parameter_supported`, and the attacker writes X's metadata. The per-issuer
redirect URI closes the rest of that case, as the distinct-redirect-URI countermeasure of RFC 9700 section 4.4 describes
(RFC text, not checked in this session). H compares the redirect URI with the ones registered for its client, which name
H's segment, so H refuses a request that names X's segment and issues no code. If X's registration endpoint answers with the
document URL as the client id instead, H fetches the document, which lists only the bare callback, and refuses X's segment
too. A hostile authorization endpoint can instead relay the browser to H with H's own segment. H then accepts the request,
but the code arrives on H's path for a login that recorded X's path, and the completion refuses a callback whose path
differs from the recorded redirect URI.

The per-issuer redirect URI fails in one case (round 7). The attacker registers its own public client at H and names Stead's
redirect URI of issuer X in that registration, which H accepts because a redirect URI is not secret. X's registration
endpoint then answers with that client id. H accepts X's segment for it, sends no `iss`, and the code reaches Stead on the
path that the login recorded. So Stead proceeds with a client from dynamic client registration only when the
`authorization_endpoint` and the `token_endpoint` of the metadata have the same origin, or when the metadata advertises
`authorization_response_iss_parameter_supported`. Otherwise the login fails as `issuer_unverifiable` before Stead sends a
registration request or shows an authorization URL, with guidance to configure a client. Same origin closes the attack
because the code then goes back to the origin that issued it: when the authorization URL that Stead shows names H, the
token request goes to H too, and X never receives the code or the verifier. The rule applies to a stored registration as
well, because the attacker can answer a later login with the same metadata. A configured client is exempt: the operator
registered it at that issuer, so the metadata cannot substitute another client. Leo approved the rule on 2026-12-19.

Three limits stay. Leo accepted the second and the third as risks for operator-configured servers in round 8. First, a split-host authorization server
that sends no `iss`, for example an authorization page on one host and a token API on another, now needs a configured
client. The failure names `mcpOAuth.clients` and the redirect URI to register. Second, the rule does not stop X's own
authorization endpoint from relaying the browser to H with the attacker's client at H and Stead's redirect URI of X. The
endpoints of X then share an origin, the code reaches Stead on X's path, and Stead sends it to X's token endpoint. The
authorization URL that Stead shows names X's host, and the consent page at H names the attacker's client. Third, X's
metadata can name H for both the authorization and the token endpoint and register the attacker's client at H. The
endpoints share an origin, H sends no `iss`, and Stead stores H's tokens under X's key. "A token goes only to the resource
origin" then sends H's access token to X's server, unless H binds the token to the `resource` that Stead sends (moderate
confidence). In both cases the operator's only defense is the consent page at H, which names the attacker's client and not
Stead. The rule closes the case where the authorization URL that Stead shows names H while the code goes to X. Both
remaining cases need the configured server, or the authorization server that the operator named, to be hostile, and the
operator chose that server, so Stead accepts them for operator-configured servers (round 8). The case of untrusted metadata
from Workspace and owner sources is decided in #2335.

The client metadata document client cannot use the per-issuer redirect URI: H accepts the one static document for every
issuer, so the `iss` rule is its only defense, and that rule fails when H sends no `iss` and X does not advertise the field.
So Stead uses the document only when the metadata sets `authorization_response_iss_parameter_supported` to `true` (OQ13,
Leo's decision). Both branches of a hostile X then fail:

- X advertises the field. H answers with its own `iss`, which differs from X, or with no `iss`, which the advertised field
  makes a refusal. The completion sends no code.
- X does not advertise it. Stead would register by DCR at X, and the origin rule above refuses the login, because X's
  metadata names H's authorization endpoint and X's token endpoint.

The document lists only the bare callback, and a registered or configured client never uses the bare callback, so neither
client kind can stand in for the other. CX uses the same per-server callback path when the metadata does not advertise `iss`
support (prior art, S4 row).

Why the CLI holds the secret (R3 of the record). With an unauthenticated completion endpoint, anyone who obtains the
authorization URL could finish the login at their own authorization server account, and Stead would store their grant as the
installation grant. Here the PKCE verifier of an installation login lives only in the waiting command, and the completion
value is useful only to that command. A leaked URL lets another person authorize, see a completion value, and do nothing with
it. The cost is one paste. The AS authorization code is single use and short lived, so it serves as the one-time code that is
bound to the login by PKCE and `state`.

The glossary already uses Attempt for a try at executing a Run, so this record is called an OAuth login, not a login attempt.

An installation login has no row (E4). The waiting `mcp:login` process holds its `state`, PKCE verifier, definition digest,
the row id and version of a stored registration, the row id and `grant_generation` of the grant of its key or the fact
that none existed, and expiry in memory, and nothing else can complete it. The definition
digest is an HMAC-SHA-256 over the server id, the transport, the URL, and the `oauth` settings, as configured. Its key is
derived with HKDF from the first configured Credential key, so the digest cannot be checked against a guessed URL without
that key. The completion, in the waiting command:

1. The `state` must equal the `state` of the login, compared in constant time, and the login must not have expired.
2. The digest of the current server definition must equal the recorded digest. Else the login fails as `server_changed` and
   stores nothing.
3. A present `iss` must equal the recorded issuer as an exact string. An absent `iss` is refused when the issuer's metadata
   sets `authorization_response_iss_parameter_supported`. The callback path must be the recorded redirect URI, so a segment
   of another issuer is refused.
4. The exchange sends the recorded `resource`, `redirect_uri` and verifier, and the grant is written under the row-version
   rule, only while the grant state recorded at the start still holds: the same row id and `grant_generation`, or still no
   row. Else the login fails as `store_conflict` and writes nothing, so a completion after `mcp:disconnect` inserts no grant
   and a completion after another login does not replace that login's grant (round 8). A failed login leaves a stored grant
   as it was.

The command accepts one completion value and then ends. It needs no running API process. It needs the web origin to serve
the callback page.

Callback input. Stead refuses a callback URL longer than 8 KiB and a callback with more than one `iss`. Each comparison of a
`state` is constant time. The callback page sends `Cache-Control: no-store` and a Content-Security-Policy that allows no
script from another origin. Stead refuses an authorization URL that is longer than 8 KiB or holds a control character. The
two length caps are Stead choices.

Callback page privacy. The query of the callback holds the `code`, the `state` and the `iss`. Three shipped paths could leak
it. The proxy redirects a signed-out visitor to `/login?callbackUrl=<path and query>` (`apps/web/proxy.ts:44-56`), so the page,
with every segment below its path, is exempt, like the shared-chat route (`apps/web/proxy.ts:32,40`). Sentry runs in the browser with Replay and a trace sample
rate of 1 (`apps/web/sentry.client.config.ts:18-34`), so the page removes the query with `history.replaceState` on load, scrubs
the URL in `beforeSend`, `beforeSendTransaction` and `beforeBreadcrumb`, and stops Replay on that route. The server and edge Sentry configurations also trace every request (`tracesSampleRate: 1`,
`apps/web/sentry.server.config.ts:13`, `apps/web/sentry.edge.config.ts:14`), so they drop the callback path and every segment below it from traces. The page also sends
`Referrer-Policy: no-referrer`, `Cache-Control: no-store`, and a Content-Security-Policy. A test asserts that no Sentry payload
and no redirect holds the three values.

Alternative: an API GET route on an API origin. It needs a new public-origin setting and a cross-site cookie at the callback.
Rejected unless Leo wants a dedicated origin setting (OQ5).

### D7. Failure, recovery, and the `auth` reason

`TOOL_UNAVAILABLE_REASONS` gains `auth` (label "login required") with a recovery reason `authorized`. The rest follows from
D2:

- No grant, or a grant in `needs_login`: the server is `unavailable` with `auth`, its catalog is withdrawn, and no
  reconnect timer runs. Each connect runs one bounded discovery first, which records the resource and the issuer that the
  grant check below needs; after it, Stead sends that server no automatic request until its grant changes. An explicit login, and
  `mcp:status` for an operator entry, can still read its protected resource and authorization server metadata. The
  reconnect requirement of `mcp-tools` is modified to say so, so no rule depends on precedence. A
  401 after a recovery leads to the same state (E1).
- Grant lookup. Each OAuth server records its exact and canonical `resource` and its exact `issuer` at each discovery (each connect
  attempt) and each login. For an operator server this is runtime state. A
  failure in the `auth` state also records the grant's row id and `grant_generation`, or that no grant existed. The recorded row id and generation come from the
  same grant snapshot that the failed request used (round 6), never from an earlier read and never from the row when the
  record is written. So a login that completes after the failed request read the grant counts as a change at the next
  attempt start, and the grant that the failed request used does not. When a later discovery
  names another issuer, the key changes, no grant exists for it, and the server is `auth`; the old grant stays until its holder
  disconnects it. The refresher uses only the recorded token endpoint and client id. A discovery that now names another issuer
  for a stored grant sends no token and no refresh to either issuer. `mcp:status` runs discovery for each operator entry, as a
  CLI can.
- Reauthorization and unknown outcomes. A login for an existing key keeps the stored grant until the replacement is saved, and
  a failed login leaves it as it was. A refresh that was sent and got no answer is the shipped unknown outcome of
  `credential-refresh`: `needs_login`, never sent again. This change adds no rule for it.
- Recovery without a restart (#1850 Q7, E2). At each attempt start the executing process compares the stored grants with the
  failure record of each server in `auth`. A login after the record is a change; a
  login for the recorded resource under another issuer is one too. A refresh is not. The comparison uses the row id and the
  `grant_generation` (D4) together, because a deleted and recreated row can reuse a generation number. Each changed server reconnects
  inline, and the new connection discovers again, so a CLI login under a new issuer applies without a restart. The changed
  servers reconnect at the same time, and the attempt waits for them before it builds the tool catalog. The wait is bounded
  by 30 seconds, the value of `DISCOVERY_DEADLINE_MS` (`apps/api/src/mcp/client/mcp-server-client.ts:47`). The shipped code
  applies that deadline to initialization (`:820-823`) and again to tool discovery (`:1321-1324`); the attempt uses it once
  for its whole wait, which is a reading of E2's "existing connect timeout". A server not ready by then stays unavailable
  for that attempt. On the shared runtime its reconnect continues under its own deadlines and applies to a later attempt.
  On the shared runtime the
  first try consumes the change: the server leaves `auth` when its reconnect starts, so a later attempt does not wait again. It enters `auth`
  again only with a new failure, whose record follows the snapshot rule above. An `auth` server whose grant did not change gets
  no reconnect at attempt start. On the shared
  operator runtime the reconnect is the existing single-flight reconnect, and concurrent attempts wait on the same one: an
  attempt that starts while it runs waits until the first attempt's 30 seconds end, and an attempt that starts after that
  does not wait.
- Guidance: the operator log names the server and the command `mcp:login <server>`, once per state change. The tool-availability
  item that the model sees carries the server name and the reason only, never a URL.
- The Failure class `auth` of provider requests is unrelated. The side-lane reason `credential` (decision and rerank models)
  stays as it is; #2273 used `credential` for forge tokens and #2290 settled `auth` for MCP servers.

## Prior art

Read-only source inspection; nothing was run. Pins: OMP `can1357/oh-my-pi@14e9165497a8`, OpenClaw
`openclaw/openclaw@998cf64a54e`, OpenCode `anomalyco/opencode@1af00716a6`, Codex `openai/codex@9f2d2897b2`, LibreChat
`danny-avila/LibreChat@b3701195f6`, LiteLLM `BerriAI/litellm@37d77a6bf3`, Open WebUI `open-webui/open-webui@f8e9e6cef5`, and the
Claude Code MCP docs (docs only). Abbreviations: OC `opencode/packages/core/src`, CX `codex/codex-rs/rmcp-client/src`, LC
`LibreChat/packages/api/src/mcp/oauth`, LL `litellm/litellm/proxy/mcp_server`, OW `open-webui/backend/open_webui`, OCL
`openclaw/src`, OMP `oh-my-pi/packages/coding-agent/src/mcp`. Paths that start with `packages/` or `codex-rs/` are relative
to the repository root.

| Decision                                                       | Reference finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Cite                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grant key (D4)                                                 | No reference puts the issuer in the grant key. OCL keys by sha256(name, URL) and stamps the issuer on the grant; OMP by profile and URL, or an explicit `auth.credentialId`; LC, LL and OW by user and server or client id. LC checks the issuer when it reuses a client, and LL binds its shared client to `dcr_issuer`. Stead differs.                                                                                                                                                               | OCL `agents/mcp-oauth-identity.ts:16-30,69-83`, `agents/mcp-oauth-status.ts:12-31`; OMP `oauth-flow.ts:33-35`, `oauth-credentials.ts:28-36,47-69`; LC `tokens.ts:431`, `handler.ts:1100`; LL `outbound_credentials/oauth_token_store.py:8`; OW `utils/oauth.py:1254`                          |
| Client identity (P1)                                           | CX and OC: configured, then CIMD, then DCR. LL puts DCR first unless `mcp_prefer_client_id_metadata_document` is set. OCL supports `clientMetadataUrl`. LC uses per-user DCR. LL has an opt-in shared DCR client per server, bound to its issuer; a CIMD or configured client is shared across users everywhere. Stead's shared registration agrees with LL.                                                                                                                                           | CX `oauth_client_registration.rs:20-26,86-88`; OC `mcp/oauth.ts:37`; LL `oauth_utils.py:205-212`, `discoverable_endpoints.py:1170-1202,2246-2256`; OCL `agents/mcp-oauth-provider.ts:164`; LC `handler.ts:1056-1102`                                                                          |
| Re-register on a changed redirect URI or origin                | OCL and LC agree. OCL drops the client on a redirect mismatch only while no authorized tokens use it.                                                                                                                                                                                                                                                                                                                                                                                                  | OCL `agents/mcp-oauth-provider.ts:213-224`; LC `handler.ts:1081-1102`                                                                                                                                                                                                                         |
| Callback (D6)                                                  | OC, CX and OMP use a loopback listener (OC, CX with a pasted-URL fallback). OCL completes on its own origin with `state` as identity and documents a login-CSRF gap. LC binds completion to the user, a CSRF cookie or a session. Stead differs: web origin, session or CLI-held secret.                                                                                                                                                                                                               | OC `oauth/redirect.ts:29-39`; CX `oauth_callback_input.rs:1-3`; OCL `gateway/mcp-oauth-callback.ts:105-130`, docs `cli/mcp/transports.md:175`; LC `callback.ts:52-83`; OMP `packages/ai/src/registry/oauth/callback-server.ts:73-75,159-160`                                                  |
| Mix-up defense, `iss` (S4)                                     | CX requires the metadata issuer and a validated `iss` when the metadata advertises `authorization_response_iss_parameter_supported`, with a shared callback. Otherwise it uses a per-server callback path. Its pasted input carries `iss`. Stead requires `iss` in the same case and compares it exactly.                                                                                                                                                                                              | CX `oauth_callback.rs:43-67`, `oauth_callback_input.rs:173`                                                                                                                                                                                                                                   |
| Bounded callback input, `no-store`, CSP, one `iss`             | OCL agrees for the callback, and it also bounds the outgoing authorize URL.                                                                                                                                                                                                                                                                                                                                                                                                                            | OCL `gateway/mcp-oauth-callback.ts:42-48,100,140`; `agents/mcp-oauth-provider.ts:273-278`                                                                                                                                                                                                     |
| Fail-closed discovery (D1)                                     | Stead is stricter. CX discards synthesized legacy endpoints; LL compares `iss` exactly. OC checks that the metadata `resource` covers the server URL, as Stead does, but uses the configured URL as the resource when no metadata exists. LC binds the metadata `resource` to the server (RFC 9728 sections 3.3 and 7.3, GHSA-gvpj-vm2f-2m23), which D1's coverage check also does, but continues with the server URL when discovery fails. OW falls back to the origin; OMP accepts a missing issuer. | CX `oauth_discovery.rs:20-22,47`; LL `discoverable_endpoints.py:3075-3078`; OC `mcp/oauth.ts:248-257`; LC `handler.ts:298-314`; OW `utils/oauth.py:576-586`; OMP `oauth-discovery.ts:376-390`                                                                                                 |
| Operator-named authorization server (P2)                       | OC agrees (`configuredDiscovery`). Claude Code allows `oauth.authServerMetadataUrl` in a project `.mcp.json`, gated only by project approval (docs only). Stead differs: only an operator entry can name it.                                                                                                                                                                                                                                                                                           | OC `mcp/oauth.ts:131-145`                                                                                                                                                                                                                                                                     |
| Admit the 401 `resource_metadata` hint and each hop            | LC agrees.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | LC `handler.ts:263-285`                                                                                                                                                                                                                                                                       |
| Abort a callback when the server definition changed            | LC agrees (`server_changed`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | LC `target.ts:98-107`                                                                                                                                                                                                                                                                         |
| SSRF guard (D5)                                                | LC guards every OAuth URL; OCL guards and exempts only the configured origin; CX guards its EMA issuer and resource URLs, with tests for `169.254.169.254`, `metadata.google.internal`, NAT64 and IPv4-mapped forms; OMP, OC and LL have no guard; OW guards only the picture fetch.                                                                                                                                                                                                                   | LC `handler.ts:35,244-290,842-860`, `hardenedFetch.ts:1-45`; OCL `infra/net/ssrf.ts:161-164,179-181`, `agents/mcp-http-fetch.ts:73-76`; CX `ema_auth_policy.rs`, `ema_auth_tests.rs:368-385`; OW `utils/oauth.py:2003-2009`                                                                   |
| Refresh (D2)                                                   | OCL and OC use a lease or single-flight and sign out only on a rejected refresh; OCL never resends after an uncertain outcome. OMP has a durable lease, takeover with no replay, and disables only on a definitive failure. CX holds a cross-process lock through refresh and persistence. LL single-flights per user and server. OW deletes the session on any failure; Stead differs from OW.                                                                                                        | OCL `agents/mcp-oauth.ts:62-80`, `agents/mcp-oauth-refresh-boundary.ts:70-79,112-128`; OC `credential.ts:52-61,142-185`, `mcp/oauth.ts:426-440`; OMP `oauth-credentials.ts:222-282`, `packages/ai/src/auth/refresh.ts:534-600`; CX `oauth/refresh_lock.rs:1-5`; OW `utils/oauth.py:1270,1611` |
| Pin the issuer at refresh and keep the grant                   | OC and OCL agree on the mechanism. OC and OMP tolerate a trailing slash; Stead compares exactly, so it is stricter.                                                                                                                                                                                                                                                                                                                                                                                    | OC `mcp/oauth.ts:513-516`; OCL `agents/mcp-oauth-status.ts:12-31`                                                                                                                                                                                                                             |
| `403 insufficient_scope` re-authorizes; reauth keeps the grant | OCL agrees. It also resends once after a 401 or a 403.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | OCL `agents/mcp-oauth-fetch.ts:59-94`, docs `transports.md:128`                                                                                                                                                                                                                               |
| A 401 after a refresh is lost access (E1)                      | OCL agrees: a 401 to the resend records that a new authorization is required, only while the stored token is still the rejected one.                                                                                                                                                                                                                                                                                                                                                                   | OCL `agents/mcp-oauth-fetch.ts:79-93`, `agents/mcp-oauth.ts:229-250`                                                                                                                                                                                                                          |
| Bearer only to the resource origin                             | OCL agrees.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | OCL `agents/mcp-oauth-fetch.ts:37-44`, `agents/mcp-http-fetch.ts:147`                                                                                                                                                                                                                         |
| Visibility and revoke (S6)                                     | OCL logout clears requester entries and can count them; OCL also has per-requester grants and a `gateway.publicOrigin` (docs only). No source-read reference calls RFC 7009 revoke; Claude Code docs say `claude mcp logout` revokes where supported (docs only).                                                                                                                                                                                                                                      | OCL `agents/mcp-oauth.ts:294-308`, docs `transports.md:132`                                                                                                                                                                                                                                   |

The revoke request is Stead's own design, so task 3.3 carries its negative test.

## Threats

Each row has a mitigation and a test in `tasks.md` (task numbers in the last column). T1, T7, T8 and T13 concern owner grants,
Workspace OAuth entries and grant binding, and move to the follow-up change with them (round 7).

| Threat                                                                                                                                                                       | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Test                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| T2 SSRF through discovery, registration, token, revocation and server URLs taken from server metadata                                                                        | Pinned, admitted connection with a fixed refusal set for every URL that operator configuration does not name, an operator-only host list, and the metadata addresses always refused (D5); redirects judged per hop; bodies bounded                                                                                                                                                                                                                                                                                                   | 1.1                     |
| T3 Phishing through the authorize URL                                                                                                                                        | The URL is shown only to the local operator, with the server name, the resource origin (the host that receives the token), and the issuer host beside it. A flag marks hosts that differ. The model never receives it                                                                                                                                                                                                                                                                                                                | 3.3                     |
| T4 Callback identity forged through `state`                                                                                                                                  | `state` is a random lookup key only. An installation login completes only in the waiting command, which holds the verifier                                                                                                                                                                                                                                                                                                                                                                                                           | 3.2                     |
| T5 Mix-up (a code from another issuer, also from hostile metadata that points its authorization endpoint at an honest server)                                                | Recorded issuer compared with `iss`; an absent `iss` refused when the metadata requires it; a redirect URI for each issuer for registered and configured clients, which an honest server refuses for another issuer's segment, and a completion that checks the segment (D6); a registered client only with one origin for the authorization and token endpoints or with `iss` support (D6, round 7); credentials keyed and AAD-bound by issuer; the client metadata document only when the metadata advertises `iss` support (OQ13) | 2.4, 2.6, 3.1, 3.2, 3.6 |
| T6 Token, session id or challenge reaches the model, owner output, logs or persisted errors                                                                                  | Tokens, client secret, `state`, verifier and `code` join the protected set when read; authorize URL never logged; errors carry a closed reason, not a response body, and the SDK error messages and `RegistrationRejectedError.body` (`parseErrorResponse` puts `Raw body:` into messages, `auth.ts:965-976`; `:2562`) are never passed on                                                                                                                                                                                           | 3.2, 4.4                |
| T9 A double refresh burns a rotating token                                                                                                                                   | Stead refresher under the lease; no `authProvider`; no `auth()` call                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 4.1                     |
| T10 A shared client is revoked or a redirect URI changes                                                                                                                     | Registration replaced on redirect mismatch; only a code exchange that returns `invalid_client` deletes the registration, and only the row id and version that it used; a refresh that returns it marks only that grant                                                                                                                                                                                                                                                                                                               | 2.4, 4.1                |
| T11 Replay of a callback                                                                                                                                                     | An installation login lives in one process that accepts one value; bounded callback input (D6)                                                                                                                                                                                                                                                                                                                                                                                                                                       | 3.3                     |
| T12 A leaked authorization URL stores an attacker's grant as the installation grant                                                                                          | The page completes nothing for an installation login; the waiting command holds the verifier and needs the pasted value                                                                                                                                                                                                                                                                                                                                                                                                              | 3.2, 3.3                |
| T14 An access token reaches another origin through a redirect                                                                                                                | The wrapper sets the header only for the resource origin, the guarded fetch refuses redirects, and token, registration and revocation requests follow no redirect (D5)                                                                                                                                                                                                                                                                                                                                                               | 3.2, 4.2                |
| T15 A login completes against a server definition that changed after it started                                                                                              | The digest of the definition is compared at completion (`server_changed`)                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 3.3                     |
| T16 The callback query leaks through the sign-in redirect, Sentry, Replay, or a referrer                                                                                     | Page exempt from the sign-in redirect; query removed on load; Sentry scrubbing; no-referrer; no-store; CSP; a payload test                                                                                                                                                                                                                                                                                                                                                                                                           | 3.2                     |
| T17 An authorization server sends `authorization_response_iss_parameter_supported` as a non-boolean, which the SDK reads as "not advertised", so a stripped `iss` would pass | Stead parses the field itself as a strict boolean and fails the login on any other value; it always passes `metadata` to `exchangeAuthorization` (D1)                                                                                                                                                                                                                                                                                                                                                                                | 3.2                     |
| T18 A login completes after `mcp:disconnect` and stores the grant again                                                                                                      | The login records the grant row id and `grant_generation`, or their absence, at its start, and the completion writes only while that state holds (`store_conflict`)                                                                                                                                                                                                                                                                                                                                                                  | 3.7                     |

`docs/product/threat-model.md` changes in each layer that ships the matching behavior: `operator-egress` (hub egress rule),
`operator-client` (the client registration, the public client metadata document, and the origin rule of a registered
client), `operator-login` (the callback and the completion value), and `operator-runtime` (grant use at the hub). The proposal
layer does not edit it.

## Risks / Trade-offs

- The change is four implementation PRs (E5, narrowed in round 7). `operator-egress` and `operator-client` ship code that
  nothing calls yet, and `operator-login` leaves a grant that no server uses. `operator-runtime` turns it on. Estimates are
  in `tasks.md` and are not measurements.
- An attempt can wait up to 30 seconds once for each grant change of a server in `auth` (E2). A server that never answers
  costs that wait once, not on every attempt.
- The redirect base is `WEB_ORIGIN[0]`, with a segment for each issuer for a registered or configured client (D6). An
  operator registers one URI for each configured client and issuer. An installation with several origins registers the first
  one; the other origins cannot complete a login. Documented, not hidden.
- DCR is deprecated and some servers refuse it. Those servers need CIMD (a public HTTPS origin) or a configured client, and
  the failure says so.
- An authorization server whose authorization and token endpoints have different origins and that does not advertise `iss`
  support needs a configured client (D6, round 7). The failure `issuer_unverifiable` names the setting and the redirect URI
  to register.
- Accepted risk (round 8): a hostile operator-configured server, or a hostile authorization server that the operator named,
  can relay the browser from its own authorization endpoint to an honest server, or name that server for both endpoints.
  The origin rule does not refuse either, and the consent page at the honest server names the attacker's client.
  Workspace and owner sources, whose metadata the operator did not choose, are decided in #2335.
- Accepted limit (round 9): the fence of a login that started with no grant is the absence of a row. If a second login
  stores a grant and the operator disconnects it before the first login completes, the first login still sees no row and
  stores its grant. This needs two concurrent operator logins and a disconnect between them, and the stored grant comes
  from a consent the operator gave. A fence that survives deletion would need a key-level counter that outlives the row.

## Migration Plan

Pre-launch, so no compatibility paths. `operator-egress` adds no migration. `operator-client` adds one: the
`stored_credentials` columns, checks, and indexes. `operator-login` and `operator-runtime` add none. Each migration is
transactional and idempotent, with `FORCE ROW LEVEL SECURITY` restored after generation. Rollback of a layer drops its
migration on a disposable database; the live instance is not reset without Leo's agreement.

## Open Questions

OQ4, OQ6, OQ10, OQ12 and OQ13 are closed. OQ1, OQ2, OQ3 and OQ8 concern grant binding, owner-declared servers and their
Settings surface, and move to the follow-up change (round 7). OQ5, OQ7, OQ9 and OQ11 are open.

- **OQ4.** Decided by Leo, 2026-12-16: refuse by default plus the operator list `mcpOAuth.privateHosts` (D5).
- **OQ5.** Redirect base: `WEB_ORIGIN[0]` plus a web callback page and an issuer segment (D6), or a dedicated `mcpOAuth.redirectOrigin`.
- **OQ6.** Decided by Leo, 2026-12-16 (E2): every runtime reconnects a changed grant inline at attempt start, with a bounded wait (D7).
- **OQ7.** Field names. Provisional: `oauth: true | { scope?, authorizationServer? }` on a remote entry in operator config;
  `mcpOAuth.clientMetadataDocument` in operator config only; `mcpOAuth.clients[]` with `issuer`, `clientId`, `clientSecret`
  (interpolated) in operator config. A repository file cannot choose a client, so the explicit client is installation-level
  only.
- **OQ9.** Cutover sub-issues. `operator-runtime` closes #1844, and the follow-up change for #2335 closes it (round 7);
  confirm that no other sub-issue is needed.
- **OQ10.** Decided by Leo, 2026-12-16, then superseded the same day by E5: six implementation layers, split to seven on
  2026-12-17, and narrowed to four in round 7.
- **OQ12.** Closed: the API builds the client metadata document from the first `WEB_ORIGIN` entry and the web route returns it (D4).
  The path `/oauth/mcp/client.json` stays provisional with the other names.
- **OQ11 (new).** The field name `mcpOAuth.privateHosts` is provisional, like OQ7.
- **OQ13.** Decided by Leo, 2026-12-18 (round 5): the client metadata document is used only when the metadata also sets
  `authorization_response_iss_parameter_supported` to `true` (D4, D6).

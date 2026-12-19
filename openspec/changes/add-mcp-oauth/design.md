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
  `operator-runtime` closes #1844 and `owner-servers` closes #2335. This supersedes the four-layer shape of OQ10.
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

- One OAuth client path for operator, Workspace and owner-declared remote servers, with one client for each installation and
  issuer (configured, the client metadata document, or one stored registration), and one grant for each holder, resource and issuer.
- Refresh that obeys the shipped lease, version and no-resend rules, and that no MCP client library can bypass.
- A token that never leaves the hub.
- A server with no usable grant fails alone and tells the owner or operator how to log in.

**Non-Goals:**

- Stdio servers with OAuth, and owner-declared stdio servers.
- Servers reachable only from a Machine's network. They keep static headers.
- Org-unit grants, per-owner grants on operator servers, and any use of an owner grant outside a Run.
- Loopback callback mode (deferred by Leo, R1 of the record), device authorization, and the sessionless `2026-07-28`
  wire. Each can be added later without changing the stored shape.
- Static headers on owner-declared servers. An owner secret store for headers is a separate decision.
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
set it: a Workspace file or an owner declaration that does is refused, because a repository or owner would otherwise choose
who receives the token. OpenCode has the same escape (`configuredDiscovery`, `packages/core/src/mcp/oauth.ts:131-145`).

### D2. Stead owns the token, the transport gets no `authProvider`

Both libraries call `auth()` on a 401, and both `auth()` functions refresh inside the call. In 2.3.1 that path refreshes with
no lease (`auth.ts:1391`), writes no exchange marker and no row version, so it can send a rotating refresh token twice. It
retries after `invalid_grant` (`:1077-1085`), and it falls through to a new authorization when a refresh fails with a server
error (`:1413-1420`). Stead uses only the low-level exports.

So Stead passes no `authProvider`. A Stead fetch wrapper around the guarded fetch does four things:

1. Before each request it reads the grant row, refreshes it under the lease when the access token expires within 5 minutes,
   and sets `Authorization: Bearer <token>`. The refresh uses the token endpoint and client id that the grant records. For
   an owner-grant server, outside an active Run attempt the wrapper refuses every request except the close of the transport,
   with no token and no refresh. This covers the SSE re-GET that `@ai-sdk/mcp` schedules on its own timer
   (`index.js:1835-1856`). It is Stead's choice in round 4; closing the transport at attempt end was the alternative.
2. On a 401 to a request that is not a tool call (`initialize`, `tools/list`, the session `GET`), it reads the row again. If
   the token changed, it sends the request once with it. Otherwise it refreshes once and sends once. A 401 to that second
   send is lost access (E1). The wrapper gives the grant version that the second send carried the state `needs_login`. For
   an installation grant this is `markNeedsLogin`
   (`apps/api/src/credential-store/storage/stored-credential.repository.ts:143-160`), which runs in the system lane. For an
   owner grant the same statement runs under `runAs(owner)`, because the system lane cannot write an owner row (D4). The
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

The wrapper sets `Authorization` only on a request to the origin of the recorded resource. The guarded fetch refuses
redirects, so a hop to another origin carries no header.

The refresh itself is `refreshAuthorization` from the SDK inside a Stead refresher that generalizes `CodexRefresher`: lease,
exchange marker, version-conditional write, 45-second exchange timeout, no resend after a possible send. Every lease, marker,
compare-and-swap and `needs_login` method of `StoredCredentialRepository` runs in `systemTransaction`
(`apps/api/src/credential-store/storage/stored-credential.repository.ts:96-160`, `:207-330`), whose policy sees installation
rows only. `owner-grants` adds owner-lane variants of `takeRefreshLease`, `renewRefreshLease`, `markExchangeStarted`,
`clearExchangeStart`, `releaseRefreshLease`, `replacePayload`, `markAbandonedExchangeNeedsLogin` and `markNeedsLogin` that run
under `runAs(owner)`, and an owner-lane `findById`. `CodexRefresher` reads the row again through `findById`
(`apps/api/src/credential-store/codex/codex-refresher.ts:129`, `:147`, `:160-161`, `:308`, `:324`), which runs in the system
lane (`stored-credential.repository.ts:195-204`), and the wrapper's 401 step reads the row again too. The system policy is
not widened. The login steps use
the SDK's `startAuthorization`, `exchangeAuthorization` and `registerClient` directly.

The alternative is a store-backed `authProvider` on the library transport. It is less code, but it moves refresh ownership into
a library that cannot honor the shipped refresh rules. Rejected.

### D3. The hub opens a Workspace OAuth entry; the Machine still reads and resolves it

The Machine keeps reading `.mcp.json` and `.stead/mcp.json` and resolving interpolation from its own environment. For a remote
entry with `oauth`, `mcp.servers` also returns the resolved URL and the OAuth flag. The hub then builds its own connection
through the same guarded fetch and the Stead wrapper of D2. It sends no `mcp.open` for that entry.

Consequences, each stated in the specs:

- The Machine never holds a token, a client secret or an authorization URL. Model-run `bash` shares the Machine daemon's OS user.
- Headers follow one rule, stated once in `mcp-oauth`: a Workspace entry with `oauth` carries none. The Machine would have
  to send resolved headers to the hub, which moves a Machine secret to the hub for no use.
- A server only the Machine can reach fails at the hub as an unreachable server. There is no fallback to the Machine relay,
  because that path has no token.
- The resolved URL joins the protected values of the server: the parts that `protectedValues` names, as for headers today.
  Hub Sentry `http.client` spans record request URLs, and `urlQueryParams: false` (`apps/api/src/sentry-setup.ts:71`) removes
  only the query, so a `beforeSendSpan` hook redacts protected values from span URLs and names. The hub learns a URL
  from a Machine, which the threat model already treats as untrusted input: the URL goes through D5.
- Wire change: `McpServerEntry` gains `url`, `oauth`, and `protectedValues` for such entries. `protectedValues` lists the
  interpolated parts of the URL, as `McpOpenResult.protectedValues` does for an opened entry (`packages/machine-protocol/src/types.ts:443-445`).
  The hub never calls `mcp.open` for these entries, so it learns the secret parts only here. `crates/machine-mcp` accepts `oauth` in the
  remote shape, and `packages/mcp-workspace/src/workspace-mcp-config.ts` does the same for the hub's own reader. A daemon older
  than the change rejects the field as unknown, so the entry is unavailable with that diagnostic. Machine and hub already ship
  from one tree; the specs add no version negotiation.

### D4. One row shape for grants and client registrations

The shared parts must be in `operator-client`, so `owner-grants` adds only the owner lane policy. All of this sits in `stored_credentials`; no
MCP-only grant table is added.

| Row                          | `service` | `kind`         | `owner_user_id` | `resource` | `issuer` | `name` |
| ---------------------------- | --------- | -------------- | --------------- | ---------- | -------- | ------ |
| Installation grant           | `mcp`     | `oauth`        | null            | set        | set      | null   |
| Owner grant (`owner-grants`) | `mcp`     | `oauth`        | set             | set        | set      | null   |
| Client registration          | `mcp`     | `oauth_client` | null            | null       | set      | null   |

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
  creates all three, so `owner-grants` adds policies only. A login for an existing key updates that row under the row-version rule;
  the unique index only stops a second row from a race or a direct insert.
- Check constraints: `mcp` rows need `issuer` and a null `name`; `oauth` needs `resource`; `oauth_client` needs a null
  `resource` and a null owner. The shipped name check requires a name only for `static` and `openai-codex`
  (`stored-credentials.ts:63-64`), so it does not keep `name` null for `mcp`. The new check does.
- Grant generation. `mcp` grant rows get an integer `grant_generation` column. A login for the key changes it; a refresh, a
  `needs_login` write, and a scope write keep it. A binding confirmation writes only the binding row, and a disconnect deletes
  the grant row. Recovery (D7) compares the grant row id and this generation, and the binding row
  id, so a refresh by another server that shares the grant is not a change. The cost: a login makes every server in `auth` on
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

The startup key check reads key ids through one aggregate function (SECURITY DEFINER or equivalent, `search_path` pinned,
returning only key ids), following the SECURITY DEFINER rules of `apps/api/src/db/AGENTS.md` P3 with its provisioning catalog
assertion. `credential:rotate-keys` re-encrypts owner rows through the system re-key policy that #2273 already allows.
`credential:rotate-keys --purge-missing` (H2) is the second exception: one SECURITY DEFINER function with a pinned
`search_path` deletes the rows whose `key_id` is in the list of missing key ids and returns counts for each kind. It
matches on `key_id` only, decrypts nothing, and returns no column other than those counts; counting by kind reads `service`,
`kind`, and `owner_user_id` inside the function. An affected owner sees `not stored` and logs in again.

Purge safety (Stead's choice, round 4). The command refuses to run when no key is configured or the configuration cannot be
read. Without `--confirm` it is a dry run that prints the counts. It passes the missing key ids explicitly: the result of the
key-id aggregate minus the configured keys. EXECUTE on the function goes to `app`, like the other P3 functions
(`docker/postgres/rls-function-owner.sql:1-88`), because no other role exists and the CLI runs as `app`. A process that runs
as `app` already holds the Credential keys and the re-key policy, so the function adds a delete of unusable rows, not a new
read. The P3 rule in `apps/api/src/db/AGENTS.md` covers functions that return identifiers or counts, not a delete across
owners, so a provisioning catalog test asserts that this is the only SECURITY DEFINER function that writes, that it is owned
by `app_rls` with a pinned `search_path`, and that it deletes only rows whose `key_id` is in its argument.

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
judge and pin steps and the undici `Agent`, and adds its own dispatch. The `AdmitAddress` locator is the request URL, so
`privateHosts` matching reads the host and port from that locator. Task 1.1 of `operator-egress` is sized with this in mind.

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
    embedded address is obfuscated), and `64:ff9b:1::/48` (local-use NAT64).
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
  metadata gets the fixed set unless it has the host of the configured server or of its configured `authorizationServer`. The metadata and unspecified addresses are refused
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

### D6. The callback lands on the web origin; owner logins complete through the API, installation logins through the CLI

The API has no public origin of its own, and `WEB_ORIGIN` is the one origin the installation already names. The callback is a
Next page under the first `WEB_ORIGIN` entry, shared by both kinds of login. The redirect URI depends on the client:

- A registered or configured client uses `/oauth/mcp/callback/<segment>`. The segment is the unpadded base64url form of the
  SHA-256 of the exact issuer string, so each issuer has its own redirect URI. A registration stores it. For a configured
  client, the operator registers the URI that Stead shows: the configuration guidance and `mcp:status` print it for each
  `mcpOAuth.clients` entry.
- A client metadata document client uses `/oauth/mcp/callback`, the one URI that the static document lists.

The page is the same for every path. It does this:

- In `operator-login` the page only shows the completion value and never calls the API. From `owner-workspace`, with a signed-in session and a
  `state` that starts with `o.`, it calls `POST /mcp/oauth/complete` with `code`, `state`, `iss`, and the path segment. If the API finds an owner
  login for that session, it completes it and the page shows the result. For a login from a Workspace entry it links back to
  the Chat; a link to Settings appears only from `owner-servers` onward (Stead's choice, round 4). A `state` that starts with `i.` is an installation
  login, and the page sends nothing to the API for it. The prefix only routes the page: a forged `o.` state finds no login.
- Otherwise, including when the API finds no owner login, it shows one completion value (the `code`, `state`, `iss`,
  and the path segment encoded together) that the operator pastes into the waiting `mcp:login` command. Nothing is stored. The page never tells
  the API anything that completes an installation login.

Mix-up defense. An owner-declared or Workspace server is untrusted, and so is every metadata document it names. The attack:
hostile metadata names an issuer X that the attacker controls, points `authorization_endpoint` at an honest authorization
server H, and points `registration_endpoint` and `token_endpoint` at the attacker. The registration endpoint answers with
the client id that Stead registered at H, which is not secret. The owner then sees H's real consent page for Stead, H sends a
code to Stead's callback, and Stead sends that code and the PKCE verifier to the attacker's token endpoint. The attacker
redeems them at H with Stead's client id, which needs no secret when that client is public. The `iss` check stops this only when H sends `iss` or X advertises
`authorization_response_iss_parameter_supported`, and the attacker writes X's metadata. The per-issuer redirect URI closes
the rest, as the distinct-redirect-URI countermeasure of RFC 9700 section 4.4 describes (RFC text, not checked in this session). H compares the redirect URI with
the ones registered for its client, which name H's segment, so H refuses a request that names X's segment and issues no
code. If X's registration endpoint answers with the document URL as the client id instead, H fetches the document, which
lists only the bare callback, and refuses X's segment too. A hostile authorization endpoint can instead relay the browser to
H with H's own segment. H then accepts the request, but the code arrives on H's path for a login that recorded X's path, and
the completion refuses a callback whose path differs from the recorded redirect URI.

This holds for registered and configured clients. It does not hold for the client metadata document client by itself: H
accepts the one static document for every issuer, so the `iss` rule is its only defense, and that rule fails when H sends no
`iss` and X does not advertise the field. So Stead uses the document only when the metadata sets
`authorization_response_iss_parameter_supported` to `true` (OQ13, Leo's decision). Both branches of a hostile X then fail:

- X advertises the field. H answers with its own `iss`, which differs from X, or with no `iss`, which the advertised field
  makes a refusal. The completion sends no code.
- X does not advertise it. Stead registers by DCR at X and uses X's segment. If X answers with the document URL as the
  client id, H fetches the document, which lists only the bare callback, and refuses X's segment.

The document lists only the bare callback, and a registered or configured client never uses the bare callback, so neither
client kind can stand in for the other. CX uses the same per-server callback path when the metadata does not advertise `iss`
support (prior art, S4 row).

This settles the cookie question left open by #2293 and the research note. The owner page makes an ordinary same-site API call
that carries the owner's bearer or cookie, so the callback does not depend on a cross-site cookie.

Why the CLI holds the secret (R3 of the record). With an unauthenticated completion endpoint, anyone who obtains the
authorization URL could finish the login at their own authorization server account, and Stead would store their grant as the
installation grant. Here the PKCE verifier of an installation login lives only in the waiting command, and the completion
value is useful only to that command. A leaked URL lets another person authorize, see a completion value, and do nothing with
it. The cost is one paste. The AS authorization code is single use and short lived, so it serves as the one-time code that is
bound to the login by PKCE and `state`.

The glossary already uses Attempt for a try at executing a Run, so this record is called an OAuth login, not a login attempt.

An installation login has no row (E4). The waiting `mcp:login` process holds its `state`, PKCE verifier, definition digest,
the row id and version of a stored registration, and expiry in memory, and nothing else can complete it.

An owner login is a row of `mcp_oauth_logins`, which `owner-workspace` creates. It holds:

- `state_hash`: SHA-256 of a 256-bit random state. The state is never stored in clear. Unique.
- the owner (`owner_user_id`, not null), the exact and canonical `resource`, the exact `issuer`, the redirect URI, the client id
  used, for a stored registration its row id and row version, `expires_at` (10 minutes), and a claim marker that the
  completion sets (round 6).
- the PKCE verifier sealed with the Credential cipher.
- the definition digest at start. One function computes it for logins and bindings: HMAC-SHA-256 over the server id, the
  transport, the URL, and the `oauth` settings, as configured or as the Machine resolved them. The key is derived with HKDF
  from the first configured Credential key, so the digest cannot be checked against a guessed URL without that key, and a
  low-entropy secret in an interpolated URL part does not leak through it. A key rotation changes the digest, so bindings
  need a new confirmation after rotation (Stead's choice, round 4). The server computes the digest; a client never supplies
  it as trusted. It travels only in the confirm request and in a display-only part of the entry card, never in model history
  or a public share. The server id is in it, so a
  repository that renames a confirmed entry to the id of an operator server cannot keep the binding (D8).
- for a Workspace entry, the binding target of D8 (a Machine and a root path), taken from the `chats` row, never from the
  request.
- the display data that Settings shows: the declared server name, never a token.

Lanes (R2 and E4 of the record). The table has an owner policy and no system policy, with enabled and forced RLS. The
completion request runs under the identity of the session, so owner B's request does not see owner A's login, finds no
`state_hash`, and fails without claiming it. A start request deletes the expired rows of its own owner, so no system reader
is needed for cleanup.

`POST /mcp/oauth/complete` (owner logins only; `owner-workspace`) claims the login in one statement (an update of an
unclaimed row, returning it), so a second completion fails before it sends a code. A completion that fails after its claim deletes its login row. Then:

1. The identity comes from the session. The owner never comes from `state`, `code`, or any body field.
2. The digest of the current server definition must equal the recorded digest. Else the login fails as `server_changed` and
   stores nothing. A Workspace login reads the entry again through the Machine and fails when it cannot.
3. A present `iss` must equal the recorded issuer as an exact string. An absent `iss` is refused when the issuer's metadata
   sets `authorization_response_iss_parameter_supported`. The callback path must be the recorded redirect URI, so a segment
   of another issuer is refused.
4. The exchange sends the recorded `resource`, `redirect_uri` and verifier. Then one transaction deletes the claimed login
   row, writes the grant row, and, for a login with a binding target, writes the binding. The transaction fails and writes
   nothing when the delete finds no row, so a binding disconnect that removed the login first wins (D8, round 6). A failed
   login leaves a stored grant as it was.

For an installation login the waiting command does the same checks (steps 2 to 4, with no login row to delete) with the `state`, verifier, and digest it
holds. It accepts one completion value and then ends. It needs no running API process. It needs the web origin to serve the callback page.

Callback input. The API refuses a callback URL longer than 8 KiB and a callback with more than one `iss`. Each comparison of a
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
  reconnect timer runs. Stead sends that server no automatic request until its grant changes. An explicit login, and
  `mcp:status` for an operator entry, can still read its protected resource and authorization server metadata. The
  reconnect requirement of `mcp-tools` is modified to say so, so no rule depends on precedence. A
  401 after a recovery leads to the same state (E1).
- Grant lookup. Each OAuth server records its exact and canonical `resource` and its exact `issuer` at each discovery (each connect
  attempt) and each login. For an operator server this is runtime state. For an owner declaration it is also stored on the
  declaration row, so the Settings list does not connect. For a Workspace entry it is in the binding row. A
  failure in the `auth` state also records the grant's row id and `grant_generation`, or that no grant existed, and for a
  Workspace entry the row id of the binding that applied, or that none applied. The recorded row id and generation come from the
  same grant snapshot that the failed request used (round 6), never from an earlier read and never from the row when the
  record is written. So a login that completes after the failed request read the grant counts as a change at the next
  attempt start, and the grant that the failed request used does not. A confirmation of a binding counts as a change. When a later discovery
  names another issuer, the key changes, no grant exists for it, and the server is `auth`; the old grant stays until its holder
  disconnects it. The refresher uses only the recorded token endpoint and client id. A discovery that now names another issuer
  for a stored grant sends no token and no refresh to either issuer. `mcp:status` runs discovery for each operator entry, as a
  CLI can.
- Reauthorization and unknown outcomes. A login for an existing key keeps the stored grant until the replacement is saved, and
  a failed login leaves it as it was. A refresh that was sent and got no answer is the shipped unknown outcome of
  `credential-refresh`: `needs_login`, never sent again. This change adds no rule for it.
- Recovery without a restart (#1850 Q7, E2). At each attempt start the executing process compares the stored grants with the
  failure record of each server in `auth`. A login or a binding confirmation after the record is a change; a
  login for the recorded resource under another issuer is one too. A refresh is not. The comparison uses the row id and the
  `grant_generation` (D4) together, because a deleted and recreated row can reuse a generation number. Each changed server reconnects
  inline, and the new connection discovers again, so a CLI login under a new issuer applies without a restart. The changed
  servers reconnect at the same time, and the attempt waits for them before it builds the tool catalog. The wait is bounded
  by 30 seconds, the value of `DISCOVERY_DEADLINE_MS` (`apps/api/src/mcp/client/mcp-server-client.ts:47`). The shipped code
  applies that deadline to initialization (`:820-823`) and again to tool discovery (`:1321-1324`); the attempt uses it once
  for its whole wait, which is a reading of E2's "existing connect timeout". A server not ready by then stays unavailable
  for that attempt. On the shared runtime its reconnect continues under its own deadlines and applies to a later attempt.
  An owner-grant set stops it when the attempt ends (below). On the shared runtime the
  first try consumes the change: the server leaves `auth` when its reconnect starts, so a later attempt does not wait again. It enters `auth`
  again only with a new failure, whose record follows the snapshot rule above. An `auth` server whose grant did not change gets
  no reconnect at attempt start. On the shared
  operator runtime the reconnect is the existing single-flight reconnect, and concurrent attempts wait on the same one.
- Owner grants stay inside Runs. A client set that uses an owner grant runs no background reconnect,
  no periodic discovery, and no refresh outside a Run attempt. It reconnects and refreshes only at attempt start or during a
  Run. At attempt start an unavailable server of such a set that is not in `auth` and has no pending changed-grant reconnect
  starts one reconnect, and the attempt does not wait for it. A server in `auth` reconnects only for a changed grant, and the attempt waits for it (E2). Every reconnect of
  such a set stops when the attempt ends, a changed-grant reconnect that passed the 30-second wait included (Stead's choice,
  round 4, made explicit in round 5). That stop does not consume the change (round 6): the server keeps a pending changed-grant
  reconnect until one try connects or fails, and each attempt start that is not `read-only` for an owner-declared server runs it again and waits for it for at most the same 30 seconds. The wait comes
  before the tool catalog, so a series of short attempts cannot stop every try before it can finish, and the owner grant
  is still used only inside an attempt. A `read-only` attempt starts no owner-declared server and runs no attempt-start reconnect for one, so it does
  not consume a change. The owner's own
  disconnect is the one exception: its revocation request, and the revocation of a token that a racing refresh returned,
  run outside a Run. Its idle stop closes the transport, and the close sends no refresh. A shared operator runtime keeps its background
  reconnect, because it uses only the installation grant.
- Guidance: the operator log names the server and the command `mcp:login <server>`, once per state change. The owner sees
  reason `auth` in the entry result and the Settings list; a Connect action there mints the authorization URL on an
  authenticated request. The entry result is model-visible, so it carries the server name and reason only, never a URL.
- The Failure class `auth` of provider requests is unrelated. The side-lane reason `credential` (decision and rerank models)
  stays as it is; #2273 used `credential` for forge tokens and #2290 settled `auth` for MCP servers.

### D8. Grant binding, the answer to the confused deputy (decided, OQ1)

A Workspace server and an owner-declared server share one grant when they name the same resource and issuer, by decision.
Consider a cloned repository whose `.mcp.json` names `https://mcp.github-like.example/mcp`, for which the owner already holds a
grant. Instructions hidden in the repository then drive that server's tools with the owner's standing grant, in a Chat where
the owner never chose to use it.

Offer eligibility and `tools.permissions` still gate every call, but an operator who wrote `mcp__<name>__*` for one server
has not agreed to a different server name from a repository using the owner's grant.

Decided mitigation, encoded in the specs: a **grant binding**. A Workspace entry with `oauth` can use an existing owner grant
only when a binding of that owner applies to it. Without one the server is `unavailable` with reason `auth`, the entry result
says confirmation is needed, and no token leaves the store. The owner confirms from the Workspace entry result in the Chat, an
authenticated request that writes one owner-lane row. The confirm request takes the Machine and the root from the
`chats` row, never from the request. It reads the entry again from the Machine, and the digest must equal the one that the
entry card showed; a file change between the card and the click refuses the confirmation.
The card shows the server name, the resource origin, and the issuer host, as Connect does (T3). Stead refuses a binding for
an entry whose id shadows an operator server id, so a repository cannot attach an owner grant to an operator server's
permission groups. The wrapper checks the binding on each request, so a disconnected binding stops the next request without
a client-set restart. A binding is unique for owner, Machine, root path, resource, issuer, and digest, so two entries at one
root with the same resource and issuer can both be bound. These four rules are Stead's choices in round 4. Settings lists grants and bindings and can disconnect either. A new login for that Workspace creates the grant and the binding
together, because the owner saw the authorize URL naming the server and issuer. Owner-declared servers need no binding: the
owner declared them.

The binding target (E3, revised 2026-12-17). A binding is `(owner, Machine, root path, resource, issuer)` and stores the
definition digest of D6, which covers the server id, transport, URL, and `oauth` settings. It applies only when the Machine, the root path, and
the digest all match, so a changed entry or another root needs a new confirmation. The check reads the root and its executor
from the Chat (`chats.workspace_root` and `workspace_executor_id`, `apps/api/src/db/schema/chats.ts:147-148`) and nothing
else. A Workspace MCP server is one that `.mcp.json` or `.stead/mcp.json` declares, so the binding does not depend on the
repository and checkout records that the UI creates.

This follows Claude Code, the model Leo chose: a project-scoped server needs a per-project approval, `claude mcp
reset-project-choices` resets it, and OAuth sign-ins are stored per endpoint (code.claude.com/docs/en/mcp, docs only). The
binding is narrower than that approval. It covers only the reuse of an owner grant by an entry with `oauth`; a Workspace
server without `oauth` starts with no approval, as it does today.

Disconnect during a login (round 6). An owner can start a login for a bound entry and disconnect the binding while the
completion waits or its code exchange is in progress. The digest, the issuer, and the grant row do not change, so without a
fence the completion would write the binding back without a new Connect. The completion therefore deletes its claimed login
row in the transaction that writes the grant and the binding, and that transaction fails when the row is gone. A binding
disconnect deletes the login rows of its target, resource, issuer, and definition digest, claimed or not, before it
deletes the binding, in one transaction. Both transactions lock the login row first, so they serialize on it: a disconnect before the final write
makes the completion fail, and a disconnect after it removes the binding that the completion wrote. The code exchange is a
network call and stays outside both transactions. The tokens of an exchange that loses this race are never stored.

Accepted residual. A different repository placed at a bound root path, with an identical entry, inherits the binding. It can
reach only the server the owner approved, with the same URL and settings. Claude Code has the same property for each project
directory.

Cost: one small owner-lane table, one confirm endpoint, one entry-card action, a Settings list with Disconnect, and one more
`auth` branch.

The alternative is to accept the risk: the grant is the owner's own, the repository can only reach tools of a server the
owner already trusts, and the existing gates apply. This is weaker. The same owner can already read the repository into
context, and injected instructions can already call any tool the operator offered. Binding closes the one new path that
the shared grant opens: attaching an owner credential to a server declaration the owner did not write. Leo decided in favor of binding on
2026-12-16.

### D9. `owner-servers`: Owner-declared servers run like Workspace servers, keyed by owner

The lifecycle below is normative in `owner-mcp-servers`. An owner-declared server needs the owner's grant, so it cannot live in the process-wide runtime. It joins the per-Chat client
set mechanism of Workspace servers: started when a Run starts, keyed by Chat and an owner-set generation (a counter on the
owner's declaration list), idle-stopped after 30 minutes, never started in a `read-only` attempt, and discarded when a
different declaration generation shows up. A Chat without a Workspace gets the owner set alone. Only Runs with the origin
`owner` or `agent` start it, and a job-notice Run takes the origin of the Run that started the job. No schedule or monitor
uses an owner grant.

Decided and default behavior:

- Eligibility: the owner's declaration offers the server, as eligibility is separate from authorization (`tool-call-permissions`).
  A group with `reject: true` for a tool id still removes it from the offer. The offer-gate requirement of `mcp-tools` is
  modified to name this source.
- Call authorization (OQ2, decided by Leo): an operator switch, `mcpOwnerServers.allowCalls`, default `false`. Off keeps
  today's rule: a call in `default` mode needs an accepting permission group for its exact tool id, and `bypass` evaluates no
  group. On, a call to a tool of an owner-declared server that has no group for its exact tool id counts as having a whole-tool allow,
  so it is authorized in `default` mode. A group for that id governs instead, so a narrow group is not widened. The decision reason is the new static reason `owner_server_allow` (the list in
  `PERMISSION_REASONS` in `run-event-payload.ts:71-79` gains it). The `tool-call-permissions` requirements are modified: the exact-identity requirement names the implicit allow, and the
  veto requirement states that an absent group rejects except for it. The two `instance-config` requirements that reject a
  call without a group (operator tool permissions and the offered-tool list) are modified with the same exception. A `read-only` Run still refuses every MCP
  tool. The switch covers no tool of an operator server and no tool of a Workspace server, whatever their names. An
  operator reads the switch as "I trust whichever remote servers my owners declare", so the operator page says so.
- Name collisions (OQ3): an owner server name equal to an operator server id, in any ASCII case, is refused at save. A
  Workspace server with the same id as an owner-declared server is unavailable with the existing reason `name_collision`
  (`apps/api/src/tools/turn-tool-catalog.ts:35`, label "tool name collision"), so a repository cannot take over a tool id the owner's permission
  groups name. Operator shadowing by a Workspace server stays as shipped. An operator server added later with a declared id wins, and the
  declared server is unavailable as `name_collision` at its next client start. `tool-calling` is modified for both cases.
- Settings lists declarations and grants separately. Deleting a declaration keeps its grant, because another declaration
  may use it. Disconnecting a grant makes every declaration that uses it `not stored` and `auth` in the next Run.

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
| Placement (D3)                                                 | OCL's node host skips OAuth servers. OMP's broker keeps refresh tokens but the access token reaches the client. OCL `oauth.authProfileId` also gives the downstream client only the current access token (docs only). Stead sends none to a Machine.                                                                                                                                                                                                                                                   | OCL `node-host/mcp.ts:470-472`, docs `transports.md:130`; OMP `packages/ai/src/auth/types.ts:275-287`                                                                                                                                                                                         |
| Use outside Runs (D9)                                          | OCL gives scheduled work no account tools. LC refuses only the interactive sign-in prompt and uses an existing grant unattended, as OW automations do. Stead refuses any use outside a Run, so it differs from LC and OW.                                                                                                                                                                                                                                                                              | OCL `agents/agent-bundle-mcp-harness.ts:407-420`, docs `transports.md:169`; LC `unattended.ts:4-12`; OW `utils/automations.py:800-807`                                                                                                                                                        |
| Visibility and revoke (S6)                                     | OCL logout clears requester entries and can count them; OCL also has per-requester grants and a `gateway.publicOrigin` (docs only). No source-read reference calls RFC 7009 revoke; Claude Code docs say `claude mcp logout` revokes where supported (docs only).                                                                                                                                                                                                                                      | OCL `agents/mcp-oauth.ts:294-308`, docs `transports.md:132`                                                                                                                                                                                                                                   |
| Grant binding (D8), call switch `owner_server_allow` (D9)      | Claude Code is the model: a project-scoped server needs a per-project approval, which `claude mcp reset-project-choices` resets, and sign-ins are stored per endpoint, so a changed definition needs a new sign-in; in Stead it needs a new confirmation, through the D8 digest (docs only). Stead's binding is narrower: it gates only the reuse of an owner grant. OMP's URL-keyed lookup lets a project `mcp.json` use the user's credential with no approval. No reference has the call switch.    | Claude Code docs `code.claude.com/docs/en/mcp`; OMP `oauth-credentials.ts:47-69`                                                                                                                                                                                                              |

D8 follows Claude Code's project approval; the D9 call switch and the revoke request are Stead's own design. That is why tasks 6.5, 6.8, 7.4 and 3.3 carry negative
tests for them.

## Threats

Each row has a mitigation and a test in `tasks.md` (task numbers in the last column).

| Threat                                                                                                                                                                       | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                   | Test                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| T1 Confused deputy: a cloned `.mcp.json` names a server the owner already granted, and injected text uses the standing grant                                                 | Grant binding per Machine and root path with a definition digest, approved from the Chat (D8, E3 revised). Accepted residual: a different repository at a bound root with an identical entry inherits the binding, as in Claude Code                                                                                                                                                                         | 6.5, 6.8                      |
| T2 SSRF through discovery, registration, token, revocation and server URLs taken from a Workspace file or from server metadata                                               | Pinned, admitted connection with a fixed refusal set for Workspace and owner sources, an operator-only host list, and the metadata addresses always refused (D5); redirects judged per hop; bodies bounded                                                                                                                                                                                                   | 1.1, 6.9, 7.7                 |
| T3 Phishing through the authorize URL                                                                                                                                        | The URL is shown only to the authenticated owner or to the local operator, with the declared server name, the resource origin (the host that receives the token), and the issuer host beside it. A flag marks hosts that differ. The model and the entry result never receive it                                                                                                                             | 3.3, 6.7                      |
| T4 Callback identity forged through `state`                                                                                                                                  | `state` is a random lookup key only. An owner login is found under the session identity, so another user finds nothing. An installation login completes only in the waiting command, which holds the verifier                                                                                                                                                                                                | 3.2, 6.4                      |
| T5 Mix-up (a code from another issuer, also from hostile metadata of an owner or Workspace server that points its authorization endpoint at an honest server)                | Recorded issuer compared with `iss`; an absent `iss` refused when the metadata requires it; a redirect URI for each issuer for registered and configured clients, which an honest server refuses for another issuer's segment, and a completion that checks the segment (D6); credentials keyed and AAD-bound by issuer; the client metadata document only when the metadata advertises `iss` support (OQ13) | 2.4, 3.1, 3.2, 6.4            |
| T6 Token, session id or challenge reaches the model, owner output, logs or persisted errors                                                                                  | Tokens, client secret, `state`, verifier and `code` join the protected set when read; authorize URL never logged; errors carry a closed reason, not a response body, and the SDK error messages and `RegistrationRejectedError.body` (`parseErrorResponse` puts `Raw body:` into messages, `auth.ts:965-976`; `:2562`) are never passed on                                                                   | 3.2, 4.4                      |
| T7 A token reaches a Machine, where model-run `bash` shares the OS user                                                                                                      | The hub opens OAuth entries (D3); `mcp.servers` carries a URL, never a header or token                                                                                                                                                                                                                                                                                                                       | 6.6                           |
| T8 One owner uses, lists or disconnects another's grant                                                                                                                      | Owner RLS lane for grants, bindings, and logins, enabled and forced, fail closed; every service read runs `runAs(owner)`; the startup key check sees key ids only; no operator read path                                                                                                                                                                                                                     | 5.2, 5.3, 5.6, 6.3, 6.10, 7.6 |
| T9 A double refresh burns a rotating token                                                                                                                                   | Stead refresher under the lease; no `authProvider`; no `auth()` call                                                                                                                                                                                                                                                                                                                                         | 4.1, 5.6                      |
| T10 A shared client is revoked or a redirect URI changes                                                                                                                     | Registration replaced on redirect mismatch; only a code exchange that returns `invalid_client` deletes the registration, and only the row id and version that it used; a refresh that returns it marks only that grant; no write crosses lanes                                                                                                                                                               | 2.4, 4.1                      |
| T11 Replay of a callback                                                                                                                                                     | An owner login is single use, expires in 10 minutes, and stores only the `state` hash; an installation login lives in one process that accepts one value; bounded callback input (D6)                                                                                                                                                                                                                        | 3.3, 6.2, 6.4                 |
| T12 A leaked authorization URL stores an attacker's grant as the installation grant                                                                                          | The page completes nothing for an installation login; the waiting command holds the verifier and needs the pasted value                                                                                                                                                                                                                                                                                      | 3.2, 3.3                      |
| T13 The startup key check or an operator command exposes owner data                                                                                                          | One aggregate returns key ids only; the purge function matches `key_id` only and returns counts; `mcp:status` and `credential:status` list no owner row                                                                                                                                                                                                                                                      | 5.2, 5.4, 5.5                 |
| T14 An access token reaches another origin through a redirect                                                                                                                | The wrapper sets the header only for the resource origin, the guarded fetch refuses redirects, and token, registration and revocation requests follow no redirect (D5)                                                                                                                                                                                                                                       | 3.2, 4.2                      |
| T15 A login completes against a server definition that changed after it started                                                                                              | The digest of the definition is compared at completion (`server_changed`)                                                                                                                                                                                                                                                                                                                                    | 3.3, 6.4                      |
| T16 The callback query leaks through the sign-in redirect, Sentry, Replay, or a referrer                                                                                     | Page exempt from the sign-in redirect; query removed on load; Sentry scrubbing; no-referrer; no-store; CSP; a payload test                                                                                                                                                                                                                                                                                   | 3.2                           |
| T17 An authorization server sends `authorization_response_iss_parameter_supported` as a non-boolean, which the SDK reads as "not advertised", so a stripped `iss` would pass | Stead parses the field itself as a strict boolean and fails the login on any other value; it always passes `metadata` to `exchangeAuthorization` (D1)                                                                                                                                                                                                                                                        | 3.2                           |

`docs/product/threat-model.md` changes in each layer that ships the matching behavior: `operator-egress` (hub egress rule),
`operator-client` (the client registration and the public client metadata document), `operator-login` (the callback and the
completion value), `operator-runtime` (grant use at the hub), `owner-grants` (the owner lane and the two system-lane exceptions),
`owner-workspace` (Workspace OAuth and the confused-deputy residual), and `owner-servers` (owner-declared servers). The proposal layer does not edit it.

## Risks / Trade-offs

- The change is seven implementation PRs (E5 and the 2026-12-17 split). `operator-egress` and `operator-client` ship code
  that nothing calls yet, and `operator-login` leaves a grant that no server uses. `operator-runtime` turns it on.
  `owner-grants` likewise stores owner grants that no server uses until `owner-workspace`. Estimates are in `tasks.md` and
  are not measurements.
- A new hub egress path for Workspace URLs. D5 limits it to public addresses, so a private-network Workspace server
  needs an entry in `mcpOAuth.privateHosts`. A wrong entry exposes that host to repository-chosen requests.
- An attempt can wait up to 30 seconds once for each grant change of a server in `auth` (E2). A server that never answers
  costs that wait once, not on every attempt.
- The redirect base is `WEB_ORIGIN[0]`, with a segment for each issuer for a registered or configured client (D6). An operator
  registers one URI for each configured client and issuer. An installation with several origins registers the first one; the other origins
  cannot complete a login. Documented, not hidden.
- DCR is deprecated and some servers refuse it. Those servers need CIMD (a public HTTPS origin) or a configured client, and the failure says so.
- A daemon older than `owner-workspace` reports an OAuth entry as unavailable with its unknown-field diagnostic.

## Migration Plan

Pre-launch, so no compatibility paths. `operator-egress` adds no migration. `operator-client` adds one: the
`stored_credentials` columns, checks, and indexes. `operator-login` and `operator-runtime` add none. `owner-grants` adds
the owner policy and the system re-key policy on `stored_credentials`, the key-id aggregate, and the purge function.
`owner-workspace` adds the `mcp_oauth_logins` table with its owner policy and the grant binding table. `owner-servers` adds the owner server table. Each migration is
transactional and idempotent, with `FORCE ROW LEVEL SECURITY` restored after generation. Rollback of a layer drops its
migration on a disposable database; the live instance is not reset without Leo's agreement.

## Open Questions

OQ1, OQ2, OQ4, OQ6, OQ10, OQ12 and OQ13 are closed. OQ3 stands as written. OQ5, OQ7 to OQ9, and OQ11 are open.

- **OQ1.** Decided by Leo, 2026-12-16: grant binding (D8).
- **OQ2.** Decided by Leo, 2026-12-16: operator switch `mcpOwnerServers.allowCalls`, off by default (D9).
- **OQ3.** Name collision defaults (D9). Stands as written.
- **OQ4.** Decided by Leo, 2026-12-16: refuse by default plus the operator list `mcpOAuth.privateHosts` (D5).
- **OQ5.** Redirect base: `WEB_ORIGIN[0]` plus a web callback page and an issuer segment (D6), or a dedicated `mcpOAuth.redirectOrigin`.
- **OQ6.** Decided by Leo, 2026-12-16 (E2): every runtime reconnects a changed grant inline at attempt start, with a bounded wait (D7).
- **OQ7.** Field names. Provisional: `oauth: true | { scope?, authorizationServer? }` (the second only on an operator entry), on a remote entry in operator config, Workspace files and owner declarations; `mcpOAuth.clientMetadataDocument`
  in operator config only; `mcpOAuth.clients[]` with `issuer`, `clientId`, `clientSecret` (interpolated) in operator config. A
  repository file cannot choose a client, so the explicit client is installation-level only.
- **OQ8.** Settings surface: a Settings section "MCP servers" listing declarations, grants, and bindings, with Connect and
  Disconnect; the binding confirmation stays on the Workspace entry result (D8). Layout is a design step in `owner-servers`.
- **OQ9.** Cutover sub-issues. None exist besides #1844 and #2335. `operator-runtime` closes #1844 and `owner-servers` closes
  #2335 (E5); confirm that no other sub-issue is needed.
- **OQ10.** Decided by Leo, 2026-12-16, then superseded the same day by E5: six implementation layers, split to seven on 2026-12-17.
- **OQ12.** Closed: the API builds the client metadata document from the first `WEB_ORIGIN` entry and the web route returns it (D4).
  The path `/oauth/mcp/client.json` stays provisional with the other names.
- **OQ11 (new).** Field names `mcpOAuth.privateHosts` and `mcpOwnerServers.allowCalls` are provisional, like OQ7.
- **OQ13.** Decided by Leo, 2026-12-18 (round 5): the client metadata document is used only when the metadata also sets
  `authorization_response_iss_parameter_supported` to `true` (D4, D6).

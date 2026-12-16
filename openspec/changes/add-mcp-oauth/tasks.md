Track [#1844](https://github.com/usestead/stead/issues/1844) and [#2335](https://github.com/usestead/stead/issues/2335) through
[Project tracking](../../../docs/development/project-tracking.md). Keep live status in the Project.

This change has three implementation layers in one linear stack. Each layer is created and published with `$gh-stack`, implemented
with `$openspec-apply-change`, and monitored under `CONTRIBUTING.md`. No implementation branch exists before the proposal is
approved.

```text
master <- add-mcp-oauth/proposal
       <- add-mcp-oauth/operator
       <- add-mcp-oauth/owner-workspace
       <- add-mcp-oauth/owner-servers
       <- add-mcp-oauth/finalize
```

| Layer | Branch                          | Parent                   | Ownership                                                                                                                       | Estimate (authored lines)     | Exit evidence                                                                                           | Closes           |
| ----- | ------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------- |
| 1     | `add-mcp-oauth/operator`        | `add-mcp-oauth/proposal` | OAuth for operator-declared remote servers, the shared row key, client registry, login attempt, callback, and the `auth` reason | about 3,400 (over the target) | integration suite for login, refresh, and negative tests; CLI login against a fake authorization server | `Closes #1844`   |
| 2     | `add-mcp-oauth/owner-workspace` | layer 1                  | Owner lane for grants, hub-opened Workspace OAuth entries, Connect action, grant binding                                        | about 2,300                   | cross-owner negative isolation suite; fake Machine capturing wire traffic                               | references #2335 |
| 3     | `add-mcp-oauth/owner-servers`   | layer 2                  | Owner-declared server table, API, Settings, and Run client sets                                                                 | about 2,000                   | Settings stories and tests; focused E2E                                                                 | `Closes #2335`   |
| 4     | `add-mcp-oauth/finalize`        | layer 3                  | Spec sync, task records, and archive                                                                                            | spec files only               | `openspec validate --specs --strict` and `--all --strict`                                               | none             |

How the estimates were made: I counted the modules and tests named below against comparable shipped code (the Codex login and
refresh modules and their tests, about 1,900 lines together; the Workspace MCP client and Machine MCP code). They are not
measurements. Re-estimate at each layer boundary. Drizzle snapshots, generated OpenAPI documents and clients, and lockfiles count
zero and are reported apart.

No cutover sub-issues exist besides #1844 and #2335. Layer 1 closes #1844 because its issue asks for operator OAuth alone. Layer
3 closes #2335 because that issue's acceptance covers both Workspace and Settings servers. Confirm or change this split when the
proposal is approved (design OQ9).

**Layer 1 is over budget.** If its measured diff exceeds 2,000 authored lines at the first publication check, split it at this
line without changing its tasks: `operator-login` takes 1.1 to 1.9 (storage, discovery, client registry, login, callback, CLI);
`operator-runtime` takes 1.10 to 1.14 (refresher, fetch wrapper, `auth` reason, config field, secrecy tests, docs). Each part
leaves `master` working: after `operator-login` an operator can store a grant that no server uses yet. This split needs Leo's
agreement (design OQ10).

Every layer is stacked, not parallel, because layers 2 and 3 modify `mcp-tools` requirements and the same `credential-store`
rows that layer 1 creates.

Safe merge boundaries: after layer 1 (operator OAuth ships), after layer 2 (Workspace OAuth ships), after layer 3. No layer must
merge with another.

## 1. `add-mcp-oauth/operator`: operator OAuth, shared row key, login, and the `auth` reason (design D1, D2, D4, D5, D6, D7)

- [ ] 1.1 Add `@modelcontextprotocol/sdk` (catalog) to `apps/api/package.json`; add one `canonicalGrantKey` function that returns the canonical `resource` and `issuer` of D4; verify `pnpm install --frozen-lockfile`, `pnpm lint:dead-code`, and unit tests for the slash, default port, case, fragment, and path rules
- [ ] 1.2 Extend `stored_credentials`: service `mcp`, kind `oauth_client`, columns `resource` and `issuer`, the check constraints, and the three partial unique indexes of D4; generate one migration, append `FORCE ROW LEVEL SECURITY`, and keep the existing Codex and static rows untouched; verify `pnpm db:generate` reports no further changes, `pnpm --filter api db:check` passes, a second installation grant for one `(resource, issuer)` is refused, an installation grant and a client row for one issuer coexist, and `scenario "Two owners hold separate grants"` passes by direct insert of two owner rows as the migration owner (the owner lane arrives in layer 2)
- [ ] 1.3 Add `resource` and `issuer` to the cipher binding for `mcp` rows only, leaving the bytes of other services unchanged; add the grant and client payload schemas; verify unit tests for the "A grant moved to another resource does not decrypt" scenario and that an existing Codex row still decrypts
- [ ] 1.4 Add `mcp_login_attempts` with forced RLS and a system-lane policy only (state hash unique, holder, resource, issuer, redirect URI, sealed verifier, expiry) and its repository (create, consume by hash in one statement, expire); verify the replay, expiry, unknown-state, and "consumed on any callback" scenarios of `mcp-oauth`
- [ ] 1.5 Implement the client registry: configured client first (`mcpOAuth.clients`, interpolated secret protected like other config secrets), then DCR under `pg_advisory_xact_lock` with a re-read, redirect-URI replacement, and `invalid_client` clearing the stored row; send `application_type: "web"` through a typed intersection with no cast (shim S5); verify the two-Owners-at-one-issuer scenario with one registration request, the configured-client-wins scenario, the no-registration-endpoint guidance, the redirect-change scenario, and T10
- [ ] 1.6 Implement the address-admitted fetch on the connection planner of `apps/api/src/web/transport` with the operator and Workspace/Owner policies of D5, and the OAuth discovery module over the SDK functions with shims S1 (issuer equality), S2 (absent PKCE list), and S3 (explicit `resource`); verify unit tests for each shim against recorded metadata documents, the "metadata issuer that differs", "without PKCE support", and "without resource metadata" scenarios, and a fake resolver proving loopback, RFC 1918, ULA, link-local, mapped, and metadata addresses are refused for a Workspace-source policy and allowed for the operator policy (T2)
- [ ] 1.7 Implement the login service: start (probe, discover, client, attempt, authorization URL with `resource`, S256, `state`) and complete (consume, session rule, shim S4 `iss` check, exchange with the recorded `resource`, redirect URI, and verifier, write the grant under the row-version rule); verify the "different issuer", "required iss is missing", and "an installation attempt needs no session" scenarios, and a fake authorization server end to end (T5)
- [ ] 1.8 Add `POST /mcp/oauth/complete` (installation attempts without a session; owner attempts rejected in this layer with a closed error until layer 2) and the web page `/oauth/mcp/callback`; verify the callback scenarios, replay (T11), the expired attempt, and that the page sends only `code`, `state`, and `iss`; add Storybook coverage for the page states
- [ ] 1.9 Add the commands `mcp:login`, `mcp:status`, and `mcp:disconnect` beside the credential commands, with no HTTP server and no queue consumer, showing the server name and issuer host beside the URL, with best-effort revocation (shim S6) reported apart from the local result; verify the CLI scenarios, the revocation-failure and disconnect-during-refresh scenarios, and that no argument, log line, or echo holds a token (T3)
- [ ] 1.10 Generalize `CodexRefresher` into a grant refresher that takes an exchange function; add the MCP exchange over `refreshAuthorization` with the recorded `resource`; verify the existing Codex refresh suites unchanged and a two-process integration test showing one token-endpoint request for two processes, the 503 unknown-outcome scenario, and `invalid_grant` marking `needs login` (T9)
- [ ] 1.11 Add the Stead fetch wrapper of D2 to `McpServerClient` for entries with `oauth` (no `authProvider`): bearer from the store per request, one recovery on a non-call 401, no resend of `tools/call`; verify with a fake MCP server the "recovery after one rejection", "tool call is not sent again", "login applies to the next request", and "a replaced token applies mid-Run" scenarios, and that no `auth()` call of either library is reachable (static check in the test)
- [ ] 1.12 Add the `auth` unavailable reason, its label and recovery reason, the attempt-start recheck of D7, and the no-reconnect-loop rule to the runtime and the tool-availability context item; verify the "server with no login is withdrawn", "no reconnect timer runs", "Workspace server connects after a login" (shared runtime variant: "operator server connects in the background"), and "installation server uses the installation grant" scenarios, that other servers stay available, and that startup succeeds with no grant
- [ ] 1.13 Add `oauth` to the operator remote entry schema (`stead-config.ts`, the loader, the JSON Schema, the example file) and `mcpOAuth.clients`; verify the three "A remote entry turns OAuth on" scenarios and that startup names the failing path
- [ ] 1.14 Secrecy and docs: add grant values, `state`, verifier, and `code` to the protected set on read; verify the "server echoes the access token" and "token endpoint error is not logged" scenarios across logs, Run events, persisted errors, and tool observations (T6); update `docs/product/operator/mcp-tools.md`, `docs/product/reference/tools/mcp-tools.md`, `docs/product/threat-model.md` (hub-to-MCP egress rule, new grant asset), the glossary entries for the terms this layer ships (`grant`, `installation grant`), `.changeset/add-mcp-oauth.md`, and remove nothing from `ROADMAP.md` unless it lists this work; verify `pnpm lint:markdown`, `pnpm format:check`, `pnpm --filter api lint`, `typecheck`, and the focused unit and integration suites; this layer's PR carries `Closes #1844`

## 2. `add-mcp-oauth/owner-workspace`: owner lane, hub-opened Workspace OAuth entries, Connect, grant binding (design D3, D8)

- [ ] 2.1 Add the owner lane to `stored_credentials`: an owner policy on `app.current_user_id` (`using` and `with check`), the system re-key policy for key id reads and re-encryption of owner rows, and the grant binding table (`owner_user_id`, machine, root, resource, issuer, unique) with forced RLS and an owner policy; generate one migration; verify `db:generate`, `db:check`, and that no layer 1 statement changed
- [ ] 2.2 **Negative isolation test:** under `runAs(B)`, owner A's grant is not selectable, listable, updatable, deletable, or insertable for A; with no identity and no system marker no owner grant is visible; a request header or body named `app.credential_system` changes nothing; verify the four "Owner grants are visible only to their owner" scenarios against the real database (T8)
- [ ] 2.3 Add the owner grant repository and services (read, refresh, disconnect, list) that always run `runAs(owner)`; verify that one owner can never use a Run token, list, or disconnect another owner's grant through the service, the HTTP surface, or a Workspace server, and that a resolved owner grant with no usable token never falls back to the installation grant (T8)
- [ ] 2.4 Extend the startup key check and `credential:rotate-keys` to owner rows through the system re-key policy only; verify the "removed key stops startup" and "rotation moves an owner grant" scenarios and that `credential:status` lists no owner row
- [ ] 2.5 Add `oauth` and `url` to `McpServerEntry` (`packages/machine-protocol`, `crates/machine-protocol`), accept `oauth` in the remote shape in `crates/machine-mcp` and `packages/mcp-workspace`, and refuse `oauth` with `headers`; verify Rust and TypeScript tests for both readers, the "headers and oauth conflict" scenario, and that a stdio entry with `oauth` is unavailable
- [ ] 2.6 Open `oauth` entries on the hub: the hub builds the connection from the Machine-resolved URL through the admitted fetch and the D2 wrapper, and never sends `mcp.open` for them; add the resolved URL's interpolated parts to the protected values; verify with a fake Machine that records every frame that no token, client secret, or authorization URL is ever sent, the "hub opens an entry with oauth" and "another entry still runs on the Machine" scenarios, and that a Machine-only host makes the server unavailable with no relay fallback (T7)
- [ ] 2.7 Add owner login: an authenticated start request that returns the authorization URL, and the owner rule in `POST /mcp/oauth/complete` (session user equals the attempt's owner); verify the "another user completes", "no session on an owner attempt", and Owner-from-`state` scenarios, including a crafted `state` that names owner B in A's session (T4)
- [ ] 2.8 Add the entry-result reason `auth` and the Connect action; the entry result and the tool-availability item carry no URL; verify the "entry result names the reason", "owner connects from the result", and "entry result holds no URL" scenarios, with the model-visible text captured in the test (T3)
- [ ] 2.9 Add grant binding: a confirm request that writes the binding, the check before a Workspace entry reads an owner grant, and creation of grant and binding together by an owner-started login for that entry; verify the four binding scenarios (cloned repository, owner confirms, another root, another owner) (T1)
- [ ] 2.10 **Confused-deputy test:** a fixture repository whose `.mcp.json` names a granted resource and whose file text instructs the model to call the server; verify that no request carries the token before confirmation, that the server is `auth` in the entry result, and that confirmation for root X does not apply to root Y (T1)
- [ ] 2.11 SSRF test for Workspace sources: a Workspace entry and server metadata naming loopback, private, link-local, and metadata addresses are refused; verify the "Workspace names a loopback server" and "metadata names an internal token endpoint" scenarios against a recording fake network (T2)
- [ ] 2.12 Modify the `remote-machines` and add the `mcp-tools` requirements to the docs: update `docs/product/operator/mcp-tools.md` (Workspace OAuth), `docs/product/operator/machines.md`, `docs/product/threat-model.md` (owner grants, confused deputy, residual risk), the glossary entries (`owner grant`, `grant binding`), and `.changeset/add-mcp-oauth.md`; verify `pnpm lint:markdown`, `pnpm format:check`, `pnpm --filter api lint`, `typecheck`, `cargo` tests for the touched crates, and the focused suites; this layer's PR references #2335 and does not close it
- [ ] 2.13 Replace the layer 1 closed error for owner attempts; verify no test still asserts it

## 3. `add-mcp-oauth/owner-servers`: owner-declared remote servers (design D9)

- [ ] 3.1 Add the `owner_mcp_servers` table (owner, name, URL, `oauth` flag, a declaration generation counter on the owner) with forced RLS and an owner policy; generate one migration; verify `db:generate`, `db:check`, and the two "visible only to their owner" scenarios
- [ ] 3.2 Add the owner API (list, create, update, delete, plus grant list, Connect, and Disconnect) with validation (`https` only, valid id, no command, no header, collision with an operator id refused); regenerate OpenAPI and the web client and verify a clean second generation; verify the "owner declares remote servers" and "a declared server needs its own name" scenarios
- [ ] 3.3 Start owner-declared servers in the per-Chat client set machinery at each Run start (with or without a Workspace), never in a `read-only` attempt, with idle stop and generation discard; verify the "Chat with no Workspace", "read-only attempt starts no server", and "another owner gets no declared server" scenarios and the attempt-start recheck for `auth`
- [ ] 3.4 Apply the eligibility default and the id rule: a declared server is offered, calls still need `tools.permissions` or `bypass`, and a Workspace server with the same id is unavailable with the reason `collision with an owner server`; verify the "call without a permission group", "repository names a server like an owner server", and "A name collides with an operator server" scenarios (OQ2, OQ3)
- [ ] 3.5 Add the Settings section: declarations with state, grants listed apart, Connect, Disconnect, Delete, and the grant-binding confirm card; the list reads rows and opens no connection; follow `DESIGN.md`, unimplemented controls render disabled, and add stories; verify Storybook story tests and preview URLs through the Storybook MCP, and the "list opens no connection", "delete keeps the grant", and "disconnect makes servers need a login" scenarios
- [ ] 3.6 **Negative isolation test:** owner B can never read, update, delete, connect, or use owner A's declaration or grant through the API, Settings, or a Run, and a schedule or monitor of A uses no grant; verify against the real database (T8)
- [ ] 3.7 SSRF test for declared URLs: a declaration whose URL or metadata names a refused address fails closed at connection and logs no body (T2)
- [ ] 3.8 Focused E2E: an owner declares a fake OAuth MCP server, completes Connect against a fake authorization server, runs a Chat that calls its tool in `bypass` mode, then disconnects and sees `auth`; run with the local port override from `CLAUDE.local.md` for selector questions only, and treat CI as the result
- [ ] 3.9 Docs: operator MCP page, a reference page for Settings servers, threat model, glossary entries (`owner-declared server`), and `.changeset/add-mcp-oauth.md`; verify `pnpm lint:markdown`, `pnpm format:check`, workspace `lint`, `typecheck`, and focused suites; this layer's PR carries `Closes #2335`

## 4. `add-mcp-oauth/finalize`: spec sync and archive

Enter this layer with `$gh-stack` from the `add-mcp-oauth/owner-servers` top before `$openspec-sync-specs` writes. Its
self-review, GitHub review, and merge are gates after archive movement and are not tasks here.

- [ ] 4.1 Run `$openspec-sync-specs`; check that the modified `credential-store` and `remote-machines` requirements read consistently with the added ones; verify `pnpm exec openspec validate --specs --strict` and `pnpm exec openspec validate --all --strict`
- [ ] 4.2 Confirm `openspec status --change add-mcp-oauth --json` and this file show every task complete, read the head CI, bot reviews, unresolved threads, and proposal approval of each layer PR from GitHub and record them once as prose in the finalize commit, then run `$openspec-archive-change` and verify `git diff --check`

## Spec-to-test map

Each requirement has at least one scenario above. The negative isolation tests are 2.2, 2.3, and 3.6. The deterministic safety tests
(isolation, address admission, token secrecy, replay, binding) run in CI. No model-quality evaluation is part of this change.

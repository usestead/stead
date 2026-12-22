# Design

## Decision record

### Leo's decisions for this change (2026-12-19)

Leo called these D1 to D6 in his message. They are L1 to L6 here, because D2 to D12 below name the decisions of this
design and keep the numbers of `add-mcp-oauth`.

- **L1. Change and issue.** One new change, `add-owner-mcp-oauth`, closes
  [#2335](https://github.com/usestead/stead/issues/2335).
- **L2. Layers.** In the planned order: `proposal`, `owner-grants`, `owner-workspace`, `owner-servers`, `finalize`.
  `owner-workspace` holds D3 (the hub opens Workspace OAuth entries) and D8 (grant binding). `owner-servers` holds D9
  (owner-declared servers) and the Settings UI. Each layer has an estimate of about 2,000 authored lines. A layer over
  budget splits along a stated split point. The last layer that satisfies the acceptance of #2335 carries `Closes #2335`.
- **L3. How an owner-declared server authenticates.** A declaration has one of three modes: OAuth, no authentication, or
  one header value (D10).
  - The header value is an owner Credential on the owner RLS lane, in `stored_credentials` with the shipped cipher.
  - It is write-only. No API returns it, and Settings never shows it after the save. It never reaches the model, logs, or
    errors.
  - It goes only to the origin of the declared URL, never across a redirect.
  - The header name is `Authorization` or an `X-` name, in any ASCII case. Hop-by-hop and reserved names are refused.
  - A change of the URL origin needs the value again, or clears it.
  - Owner-declared servers are remote only.
  - A negative isolation test proves that another owner can never read, list, use, or overwrite the value.
- **L4. A missing or lost grant.** The Run continues without the tools of that server, and nothing waits for a login.
  A notice that only the owner sees names the server, says that it needs a login, and links to Connect in Settings. The
  model never sees it, and no login material appears in the Chat. Workspace entries keep Connect and Confirm on their
  entry result (D8). D11 names the carrier.
- **L5. The two limits of the mix-up defense are accepted** (D12). The relay through the authorization endpoint of a
  hostile issuer, and a hostile issuer that names the honest server for both endpoints, are accepted risks in
  `docs/product/threat-model.md`. When the registrable domain of the issuer differs from that of the resource, the Connect
  response shows `Login is handled by <issuer host>, not <resource host>` before the authorization URL. The Public Suffix
  List decides the registrable domain.
- **L6. Kept as decided earlier.**
  - One grant for each owner, resource, and issuer, shared by every declaration (#2290 Q2).
  - `mcpOwnerServers.allowCalls`, off by default, with the decision reason `owner_server_allow` (OQ2).
  - The name-collision rules (OQ3).
  - Owner grants serve only Runs whose origin is `owner` or `agent`.
  - Grant binding (D8) for Workspace entries. Owner-declared servers need no binding.
  - The Settings section "MCP servers" lists declarations, grants, and bindings, with Connect and Disconnect. Its layout is
    a design step in `owner-servers` (OQ8).

### Leo's decisions after the self-review (2026-12-19)

- **L7. The login notice carries the entry card (F1).** For a Workspace OAuth entry that needs an action, the display-only
  login notice carries the same card as the `enter_workspace` entry result (D11).
  - The card shows the server name, the resource origin, the issuer host, and the L5 warning when it applies.
  - It offers Confirm when a grant exists and no binding applies, and Connect when no grant exists or the grant was lost.
  - The notice is written at Run attempt start, wherever the Workspace root came from: Chat creation, a Project start
    location, an owner fork, or a changed entry digest.
  - Owner-declared servers keep the notice that links to Connect in Settings (L4).
  - Confirm from the notice follows the rules of Confirm from the entry card (D8). The Machine and the root come from the
    `chats` row, the entry is read again, and the digest must match the card.
  - `context-injection` declares the card, its digest, and its action fields display-only.
- **L8. A grant disconnect removes its bindings (F14).** A grant disconnect deletes, in one transaction, the grant, every
  binding of that owner, resource, and issuer, and the pending login rows of that key. Afterwards every repository needs a
  fresh Confirm (D6).
- **L9. Five layers with named seams (F16, OQ14).** Keep the five implementation layers and re-estimate at each layer
  boundary. A layer that measures over the budget splits along a seam that `tasks.md` names in advance. Name a split
  point for each of layers 1, 2, and 4. Revise the estimates with the measured sizes of the merged `add-mcp-oauth`
  layers: #2343, #2347, and #2351, about 3,000, 2,700, and 3,000 authored lines.

### Leo's decisions on the open questions (2026-12-19)

- **L10. A purge keeps the bindings of the grants that it deletes (OQ28).** Leo accepts the risk.
  - A purge is an operator action against a lost key. It is not a revocation by the owner.
  - The owner already approved the exact entry and digest of each binding.
  - So the purge deletes no binding, unlike a grant disconnect (L8).
  - Residual: a binding survives only in one narrow case. An operator put a new key first, and the grant was not
    re-encrypted. The owner confirmed the binding after that key change, so its digest uses the new key. The purge then
    deletes the grant, and the next login of that key applies the binding with no new Confirm.
  - A binding whose digest used the removed key is already void (S9), so it cannot survive.
  - OQ28 is closed.
- **L11. The login card and the server entry ship in layer 5 (OQ24).** Leo accepts the plan of S8.
  - Interim gap between layers 3 and 5: a Chat whose root came from Chat creation, a Project, or a fork shows no card.
  - Its Workspace OAuth servers stay unavailable as `auth`, so the gap fails closed.
  - OQ24 is closed.
- **L12. The recommendations of OQ22, OQ23, OQ25, OQ26, and OQ27 are accepted.**
  - OQ22: the purge uses its own marker, not a role (S12).
  - OQ23: a Workspace `oauth` entry with a private-host MCP server URL is refused (S13).
  - OQ25: no binding is re-stamped after a key change (S9).
  - OQ26: the no-repeat store is the column `chats.mcp_login_notices` (S10).
  - OQ27: operator servers get no server entry in this change (S11).
  - OQ16 is closed too, because L7 answers it.

### Leo's decisions on the layer 2 questions (2026-12-21)

- **L13. No cap on the pending logins of an owner.** Expiry and the global rate limit bound them. A pending login holds
  no token and fences nothing that a later login needs. Leo accepts the risk.
- **L14. Connect with a Machine or root field keeps answering `400` (N10).** The validation pipe refuses unknown fields,
  so no such request starts a login. Finalize reworded the `mcp-oauth` scenario "A request names another root" to the
  `400`. It also moved N25, N26, N29, and N33 into the specs, because they are shipped behavior.
- **L15. An origin change needs a new header value (OQ15).** An update that changes the origin of an owner server
  without a new value is refused, as S2 and D10 say.
- **L16. One host rule per login kind (OQ18).** The operator `mcp:login` keeps its subdomain flag, and the owner Connect
  uses the registrable-domain warning (S5).
- **L17. A Workspace OAuth entry with an operator id is `name_collision` (OQ19).** It does not shadow the operator
  server (S6). `owner-workspace` builds that check at use.
- **L18. The reserved header names are those of S7 (OQ20).** Hop-by-hop names, `X-Forwarded-*`, `X-Real-IP`,
  `X-HTTP-Method-Override`, and `X-Method-Override` are refused. An allowed name is `Authorization` or an `X-` name,
  compared case-insensitively.
- **L19. A source check of header prior art comes before `owner-servers` code (OQ21).** It reads LibreChat's per-user
  custom variables for MCP server headers and the Claude Code docs for remote-server `headers`. Its findings go into
  [Prior art](#prior-art) and the layer 4 PR. A defect it finds in D10, D11, or D12 stops layer 4 for a decision.

Leo decided these on 2026-12-21, after the review of layer 4. None changes behavior.

- **L20. The race between two login starts stays accepted.** No advisory lock guards it.
- **L21. The protected values stay process-wide.** Issue [#2396](https://github.com/usestead/stead/issues/2396) scopes
  the redaction of owner secrets to their owner.
- **L22. The link from a declaration to its header row gets no composite foreign key.** Row-level security and the
  owner-scoped writes keep the two rows of one owner.
- **L23. The E2E of task 5.3 opens no connection.** An API integration test with a scripted resolver and transport
  covers declare, connect, call, and disconnect; the browser E2E covers the Settings section and the notice card over
  seeded rows. No private-host exemption and no TLS fake enter the product. Finalize runs the live check.

### Carried from `add-mcp-oauth`

The archived design
([`2026-12-19-add-mcp-oauth/design.md`](../archive/2026-12-19-add-mcp-oauth/design.md)) records each item below in full.
This change builds on them and does not decide them again.

- **R2.** The startup key check reads distinct `key_id` values through one aggregate function. Owner logins live on the
  owner RLS lane and complete under the identity of the session.
- **R4.** Owners see only their own grants. No operator command or endpoint reads an owner grant.
- **E2.** A server in `auth` whose grant changed reconnects at attempt start, before the tool catalog, with a bounded wait.
- **E3 (revised 2026-12-17).** A grant binding names the owner, the Machine, and the Workspace root path, with the resource,
  the issuer, and a definition digest. It follows Claude Code's project approval.
- **E4.** `mcp_oauth_logins` holds owner logins only.
- **E5 and the 2026-12-17 split.** Owner work is three layers: `owner-grants`, `owner-workspace`, `owner-servers`.
- **H2.** `credential:rotate-keys --purge-missing` deletes the rows of a removed key, matching `key_id` only.
- **Round 4 (Stead's choices).** The callback page links back to the Chat. The definition digest is an HMAC with a key
  derived from the first Credential key. D8 adds its key id, so a rotation keeps a binding (F3). Owner-grant sets reconnect only inside an attempt, and their wrapper refuses
  requests outside one. The purge is a dry run unless `--confirm` is given. A binding for an entry that shadows an
  operator server is refused, the binding is checked on each request, and it is unique per digest.
- **Round 5.** An owner-grant reconnect for a changed grant stops when its attempt ends. The `owner_server_allow` exception
  modifies `instance-config` too.
- **Round 6.** A stopped owner-grant reconnect stays pending and runs again at each later attempt start, with the same
  30-second wait. The omitted-permissions rule names the `owner_server_allow` exception. An owner completion deletes its
  login row in the transaction that writes the grant and the binding, and a binding disconnect deletes the matching login
  rows first. A completion claims its login row in one statement before it sends the code.
- **Round 7.** The operator layers shipped the owner grant unique index of D4 and the `workspace` and `owner` sources of
  the D5 fetch. The `owner` source has no caller until this change.
- **Round 8.** The two mix-up limits are accepted for operator servers. Workspace and owner sources are decided here (L5).

### The four review findings carried from `b8388c987f`

- **C1. A grant disconnect fences pending logins.** An owner grant disconnect deletes the login rows of its key, claimed or
  not, before it deletes the grant, in one transaction (D6). `mcp-oauth` "An owner disconnect cancels the logins of its
  key".
- **C2. Explicit Connect works outside a Run.** The four owner requests that run outside a Run are listed, and none sends a
  stored token or header value to the MCP server (D7). `mcp-oauth` "Owner Credentials are used only inside a Run attempt".
- **C3. The Connect response holds the `state`.** The secrecy rule allows the `state` only in the authorization URL that
  goes back to the owner who requested it (D6). `mcp-oauth` "Grant secrets never escape", modified.
- **C4. A binding is checked against operator names at each use.** An entry whose id equals an operator server id gets no
  binding and is unavailable as `name_collision`, also when the operator adds that server later (D8). `mcp-oauth` "A
  binding is checked at each use", and `tool-calling`.

### Stead's choices in this proposal (not decisions by Leo)

Each has an open question below. L7, L9, and L12 close OQ14, OQ16, and OQ17. L15 to L18 close OQ15 and OQ18 to OQ20.

- **S1.** The layers estimated over budget split now (`tasks.md`): `owner-workspace` into `owner-logins` and
  `owner-workspace`, and `owner-servers` into `owner-servers` and `owner-settings` (OQ14, closed by L9). This
  records how the five layers came about; L9 keeps five layers with named seams.
- **S2.** A header value cannot be cleared by an origin change. The update that changes the origin must carry a new value,
  or Stead refuses it. L3 allows either form (OQ15).
- **S3.** The login notice is a new display-only part of the reply, like the step-cap notice. It is not a context item,
  because the glossary defines a context item as model input (D11, OQ16).
- **S4.** Settings offers Connect on a binding, which reads the entry from the Machine and root of the binding. So the
  login notice covers a bound Workspace server too, and a lost Workspace grant has a Connect in Settings (OQ17). L7 now
  gives every Workspace entry that needs an action the entry card as its notice, and Connect on a binding stays.
- **S5.** The owner Connect uses the registrable-domain warning. The operator flag of `mcp:login` keeps its shipped
  subdomain rule (OQ18).
- **S6.** A Workspace entry with `oauth` whose id equals an operator server id does not shadow it. It is unavailable as
  `name_collision` (C4, OQ19).
- **S7.** The reserved header names are hop-by-hop names, `X-Forwarded-*`, `X-Real-IP`, `X-HTTP-Method-Override`, and
  `X-Method-Override` (OQ20).

Choices made while applying L7 to L9 and the self-review findings. L11 and L12 accept each of them:

- **S8.** `tasks.md` also names seams for layers 3 and 5, because their revised estimates are over budget too. The login
  notice and the F5 server entry ship in layer 5 with the declared-server notice, so layer 3 shows the card on the entry
  result only, and its gap fails closed (OQ24).
- **S9.** Removing an old Credential key voids the bindings whose digest it keyed, and the owner confirms again. Bindings
  are not re-stamped at use (F3, OQ25).
- **S10.** The no-repeat store of the notice is the column `chats.mcp_login_notices` (F4, OQ26).
- **S11.** The server entry of the availability record covers owner-scoped servers only. An operator server in `auth`
  that never connected keeps the shipped behavior (F5, OQ27).
- **S12.** The purge is gated on its own marker, not on a role that only the CLI uses (F2, OQ22).
- **S13.** `privateHosts` exempts only authorization-server requests of Workspace and owner sources, so their MCP server
  URLs get no exemption in any mode (F9, OQ23).

### Implementation notes (`owner-logins`, 2026-12-19)

Recorded while layer 2 was implemented. Each is a narrowing or a detail the decisions above left open.

- **N9. A login row keeps what discovery found.** The row of D6 also holds the authorization server metadata that the
  Connect discovery read, the client source and its token endpoint authentication method, and the Chat of a Workspace
  login. The completion exchanges the code with those endpoints and discovers nothing again, so C2 keeps four requests
  outside a Run and a hostile issuer cannot swap its endpoints after the consent.
- **N10. A Connect request names only the Chat and the server.** The global validation pipe refuses unknown fields, so a
  request that also names a Machine or a root fails with `400` and starts no login. The scenario "A request names
  another root" says such fields are ignored. Both leave the Machine and the root of the Chat as the only ones used.
- **N11. The wire gains fields without a protocol version.** `Server` gains `url` and `oauth`. Both are additive, as
  the earlier additions of `stead.machine.v1` were, so the protocol version stays and the fingerprint is recorded.
- **N12. The digest of a Workspace entry names the transport `http`.** The hub learns only that an entry is remote
  Streamable HTTP, so the Connect and the completion both digest the server id, `http`, the URL, and the scope.
- **N13. Until layer 3, an entry with `oauth` is unavailable as `this server needs a login`.** The hub sends no
  `mcp.open` for it and the daemon refuses one, so the interim state fails closed. Layer 3 replaces the reason with
  `auth` and opens the entry. Closed by `owner-workspace`.
- **N15. The Machine of a binding is the Machine name of the Workspace root.** D8 reads the binding target from
  `chats.workspace_root` and `workspace_executor_id`. The executor id is the Machine name that the `machine://` locator
  of the root names, so a login stores that name and the path of the locator, and layer 3 compares the same pair.
- **N16. A confirmation names the grant key that its card named.** Until layer 3 records a grant key with each entry
  result, the confirm request carries the resource and the issuer of the grant beside the digest. Stead needs a grant
  of that owner for that key and a resource on the origin of the entry URL, so a request can bind an entry only to a
  grant that the owner holds for that origin. Layer 3 can take the key from the recorded entry result instead.
- **N17. Connect does not refuse an entry named like an operator server.** The confirm request refuses it, and the
  check at use of task 3.2 makes any binding of such an entry inert, so a login for it stores a grant that no
  connection of that entry uses. Closed by `owner-workspace`: such an entry is `name_collision` and gets no token.
- **N27. A confirmation and a completion read the bindings under the grant lock.** Each takes the update lock on the
  owner grant of its key, then reads the bindings of the target and key and deletes those it supersedes in the same
  transaction. Two of them across a key rotation run one after the other, so they never leave two bindings of one
  entry. A read before the transaction let both see no binding and both insert one.
- **N14. The registrable-domain warning ships with `owner-bindings`.** It needs the `tldts` entry of task 2.6, so the
  Connect response of the `owner-logins` half has no warning field.

### Implementation notes (`owner-workspace`, 2026-12-20)

Recorded while layer 3 was implemented. N13 and N17 close here; N24 keeps N16.

- **N18. An attempt holds the client set from its start.** The fetch of an owner-scoped connection counts as inside an
  attempt while an attempt start runs `startForChat` for that set, and while the model call of an attempt holds it
  (`beginAttempt` to `endAttempt`). Between those two points, during the rest of context preparation, it refuses every
  request but the close. A reconnect that the attempt start did not wait for and that is still running then fails,
  without consuming a changed grant of a server in `auth`, and the next attempt start reconnects it. The hold ends when
  the last model call releases it, and every owner-scoped connect in flight stops then (D7).
- **N19. An owner-scoped server runs no reconnect timer inside an attempt either.** D7 suspends the timer outside an
  attempt. This layer runs none at all for an owner-scoped server: a server that drops during an attempt stays down
  until the next attempt start reconnects it, which fails closed and needs no timer that an attempt end must cancel.
- **N20. The attempt scope names the owner and the origin.** The attempt start records the owner and the origin of
  its Run for the Chat, and an entry during the attempt uses that record. Only an origin that
  `usesOwnerCredentials` admits gets an owner connector. The owner comes from the Run, never from the Machine answer.
  A client set started with no such record has no owner connector, so its entries with `oauth` stay `auth`.
- **N21. The auth record of a Workspace entry holds its bindings.** "A server records its grant key" asks for the row
  id of the binding that applied. The record holds the fingerprint of the grants of the resource and the ids of every
  binding of the entry at that root whose digest names the entry as it is now, whatever its issuer. So a confirmation
  or a binding disconnect changes the record, and the next attempt start reconnects a server in `auth`.
- **N22. The collision check at use reads the operator server ids of the process.** C4 checks each request against the
  operator server ids. The configuration changes only at a process start, so the client set reads them when it starts,
  and the wrapper checks them again on each request.
- **N23. The entry card is its own part and its own Run event.** A Workspace entry reports each card through a
  per-call sink, as a derived decision is reported. At the settlement of the entry call the attempt appends a
  `run.mcp_login_card` event and a `data-mcp-login-card` part after the call's part, so the live stream, the reply
  rebuilt from events, and a Continue that replays kept parts all hold the same card. The login notice of layer 5 can
  write the same part and event. The issuer host is the issuer that the last connect discovered.
- **N24. N16 stays: a Confirm card carries the grant key.** The confirm request keeps the resource and the issuer
  beside the digest, and the card holds them, so the request names the key that the card showed. Layer 3 records no
  key per entry result on the server.
- **N25. A Confirm card names its Workspace root.** The digest does not cover the root, so a Confirm card that a Chat
  kept from an earlier root would bind the current root of the Chat. The card holds the root it was shown for, the
  confirm request carries it, and a request whose root is not the current root of the Chat answers `409` with
  `server_changed`.
- **N26. Connect from a card shows a changed offer first.** The card was recorded at the last connect; Connect discovers
  again. When the fresh answer names another resource origin, login host, or warning than the card, the card shows the
  fresh answer and opens the login only when the owner continues, so the L5 warning is never skipped.
  key per entry result on the server, so the confirm route and its OpenAPI document are unchanged.
- **N48. A reconnect that the attempt start launches keeps the gate open until it settles.** The attempt start does not
  wait for the reconnect of a dropped owner-scoped server, but the SDK sends its first request a few microtasks after
  the start lowers its gate and before the model call takes its hold. The wrapper refused that request, and with no
  reconnect timer (N19) the server stayed down. `reconnectOwnerScoped` now returns the connects it launched, and the
  client set counts each one as an attempt start until it settles.

### Implementation notes (`owner-declarations`, 2026-12-21)

Recorded while layer 4 was implemented. Each is a narrowing or a detail the decisions above left open.

- **N28. A declaration keeps its header name in plaintext too.** D4 puts the name and the value in the payload, and it
  stays there. The declaration row also holds the name, so a read decrypts nothing and a declaration whose value the
  purge removed still shows its name with `valueSet` false.
- **N29. A changed header name needs a new value, like a changed origin.** The payload binds the name to the value, so a
  rename without a value would leave them apart. Stead refuses it with `header_value_required` and never opens the old
  value to re-seal it.
- **N30. `header_missing` recovers as `header_entered`.** Each unavailable reason of the tool availability vocabulary
  has a recovery reason, so the new reason gets one.
- **N31. The declaration generation is a row of its own.** `mcp_owner_server_lists` holds one row per owner with forced
  row-level security, and every create, update, and delete of a declaration raises it in the same transaction.
- **N32. A structural refusal answers `400`, a closed refusal `422`.** A body with a field outside the declaration
  (`command`, `env`, `authorizationServer`) or a name outside the server id rule fails in the validation pipe, as N10
  does for Connect. The rules of D9 and D10 answer `422` with a closed reason: `invalid_url`, `invalid_header_name`,
  `invalid_header_value`, `header_value_required`, `name_collision`, `name_taken`, or `key_missing` when the
  installation has no Credential key to seal a header value.
- **N33. A declared URL may not hold a user name or a password.** Such a URL would carry a Credential outside the header
  value and its write-only store.
- **N34. A header value is visible Latin-1.** The spec refuses control characters. Stead also refuses characters above
  U+00FF, which an HTTP field value cannot carry.
- **N35. A changed URL forgets the recorded grant key.** The recorded resource and issuer of an `oauth` declaration
  belong to the URL it logged in with, so an update that changes the URL or leaves `oauth` clears them.
- **N36. The echo scenario of "A header value is write-only" is verified with the wrapper.** Task 4.2 lists it, but no
  result reaches the model until declared servers run in task 4.4; task 4.3 verifies "A server echoes the header
  value". The save already adds the value to the protected values.
- **N47. A header value joins the protected values only after its save.** A refused request, a name taken, or another
  owner's id adds nothing. The protected values stay process-wide, so one owner's value is redacted in another owner's
  output too; the threat model records it as an accepted risk. Only a value of at least 16 characters with an estimated
  64 bits joins the process-wide values. The server's own protected values have no minimum, so a shorter value is still
  redacted in the declarations, results, and errors of that server, and nowhere else.

### Implementation notes (`owner-servers`, 2026-12-21)

Recorded while tasks 4.3 to 4.6 were implemented.

- **N37. A declared set is keyed by the generation and the header rows.** The purge deletes a header row and sets the
  reference to null without raising the generation, so a key of the generation alone would keep sending a purged value
  from memory. The key is the generation with the ids of the header rows that the declarations reference.
- **N38. A header value that does not open is `header_missing`.** The value opens with the origin of the declaration, not
  of the row. A row that the purge removed, or one that does not decrypt for that origin, makes the server unavailable
  with `header_missing`, and nothing is sent.
- **N39. A `read-only` attempt keeps a cached set and uses nothing of it.** It reads no declaration, reconnects nothing,
  and offers and resolves no declared tool, as a cached Workspace set is kept for a later `default` attempt.
- **N40. The implicit allow reads a flag of the executor.** Only the resolver of a declared set marks an executor
  `admission.ownerServer`, and `constrainDynamicToolResolver` resolves each source only from its own set, so an
  operator or Workspace tool never carries the flag. `mcpOwnerServers.allowCalls` rides on the compiled policy, and the
  evaluator version is `tool-call-permissions-v2`. The chat-creation decision enum does not gain the reason, because a
  path decision never produces it.
- **N41. "A read-only turn keeps the prompt prefix" is verified with a declared server.** The scenario assumes that the
  owner declares none. With one, the system prompts of the two turns are identical, the declared tool is the only
  declaration that differs, and the tool availability reminder lists it under `Removed tools:`, as for a Workspace
  server.
- **N42. The isolation scenarios of 4.5 run at the attempt start over the real store.** "Another owner cannot use the
  value" and "Another owner gets no declared server" start the declared set of owner B through the store on B's lane
  with forced row-level security, as an attempt start does, rather than through a whole Run of B. The Run-level test runs
  the whole chain for one owner: the offer, the resolver, the attempt hold, `owner_server_allow`, and the call.
  Superseded in layer 5: `owner-declared-servers.integration.test.ts` runs a whole Run of owner B while the declared set
  of owner A is connected in the same worker and `allowCalls` is on. B's Run is offered no tool of A and sends nothing.
- **N43. "Two declarations share a grant" is verified with two declarations of one resource and issuer.** The Workspace
  half of the scenario reads the same owner grant key, which the `owner-workspace` tests already cover.
- **N44. A declared `oauth` server records no grant key yet.** It discovers its resource and issuer at each connect, as a
  Workspace entry does. Writing them to the declaration for the Settings state is left to `owner-settings`.
- **N45. A declared server reconnects at an attempt start as a Workspace entry does.** `reconnectHolding` keeps the gate
  open for each connect it launches (N48), so a `none` or `header` server that dropped once connects at the next attempt
  start. `owner-server-clients.ts` lives at the root of `mcp/`, because `runs/` imports it and subfolders are private.
- **N46. Only `serverStates` reports why a declared server is down.** A declared server that never started has no tool
  ids, so `header_missing` and a declared `name_collision` reach no tool availability entry. `serverStates` is the
  surface for the Settings list of `owner-settings`.

### Implementation notes (`owner-notices`, 2026-12-22)

Layer 5 ships as three PRs: `owner-notices` (task 5.1), `owner-settings-api` (the API of tasks 5.2 and 5.3), and
`owner-settings` (the Settings section, the browser E2E, and the pages of tasks 5.2 to 5.4).

- **N49. The card of a declared server holds its name and the action `settings`.** It names no login host, because its
  login starts in Settings. It reuses the part and the Run event of N23, so every rule of the Workspace card applies.
- **N50. The notice state stores the card and the user message it answers.** `chats.mcp_login_notices` maps a server id to
  `{ card, replyTo }`. The user message is stable across a retry, a Continue, and a Regenerate, while the reply row is
  not. An attempt that changes nothing writes nothing.
- **N51. An entry-result card is recorded in the transaction of its `tool.completed` event.** The event is the durable
  tool result, so a crash cannot leave one without the other.
- **N52. A server entry is part of the availability record, not of the tool manifest.** The attempt compares it with the
  record of the last dispatched turn, stores it with the record, and names it in the reminder. A recorded server whose
  reason changes keeps its entry; one that the attempt no longer offers is listed as removed.
- **N53. A declared server holds its name in the state of an attempt.** The merge of declared and Workspace servers drops
  each Workspace entry with a declared name in any ASCII case, whatever its reason. A repository chooses its entry names,
  so without this rule one entry could add a second record under that name: the reminder repeated on every Run, and the
  first attempt after a compaction failed on the duplicate.
- **N54. The Confirm scenarios of a notice use the tests of the entry card.** The notice holds the same card and posts to
  the same route, so "The owner confirms from a notice" and "A changed entry refuses a Confirm from a notice" are the
  shipped tests of `owner-binding` and the card component.

### Implementation notes (`owner-settings`, 2026-12-22)

- **N55. A completion protects its `code` and `state` only after the claim.** The `owner-logins` layer (#2379) protected
  both before it. A signed-in owner with no pending login could then add any text of up to 8,192 characters that passes
  the entropy gate to the process-wide protected values, and so redact it for every owner until a restart. The claim
  sends only the hash of `state` to the database, so nothing needs protection before it. The other owner routes were
  checked: a header value joins after its save (N47), and stored tokens, verifiers, and secrets come from rows. Three
  values are still chosen outside Stead and join the list: the `code` of a claimed login, and the tokens and the
  registered client secret that an authorization server returns, which can be a server the owner runs. Each needs a
  login or a registration that Stead started. Issue [#2396](https://github.com/usestead/stead/issues/2396) scopes them.
- **N56. Settings reads the state of a declaration from its recorded grant key.** This replaces the plan of N44 and N46:
  `serverStates` lives in the client set of one Chat, so it cannot answer a page that opens no connection. The completion
  of a login records its canonical resource and issuer on every `oauth` declaration of the owner with that URL, in the
  transaction that writes the grant. A new declaration of a known URL copies the key. `serverStates` still feeds the
  notice. A grant whose Credential key is gone reads as `needs login` on a declaration or a binding, and as
  `key missing` in the list of logins.
- **N57. A login of a declaration has no target and compares the declaration at its end.** The completion reads the
  declaration of that name again and compares its digest, as it does for a Workspace entry. The final transaction writes
  nothing when no `oauth` declaration of that name and URL remains.
- **N58. An attempt start checks the grant and the binding of a connected server.** Before this, a set that was still
  connected offered its tools in the first Run after a disconnect. The first call then failed with no token sent, and the
  notice came one Run later, against "Disconnect makes servers need a login". The check reads the store and sends no
  request. A failed read leaves the server as it is, because each request checks again.
- **N59. The layout of the section.** One page holds three lists in the order that a login flows: "Your servers",
  "Logins", and "Workspace access". Each row names its item, its state, and its actions, and each removal states its
  consequence first. Two tabs, and a login nested under each server, were rejected: a login can serve several servers and
  Workspaces, so nesting would show it more than once.
- **N60. The browser E2E seeds a login that no key opens.** The E2E stack holds no Credential key, so the login reads
  `Key missing` and its disconnect sends no revocation. The states `active` and the Connect disclosure are covered by
  stories, and the login itself by the integration test of L23.
- **N61. The reference page names `owner-mcp-servers` only after the spec sync.** The Markdown check resolves `spec`
  against `openspec/specs`, and that capability exists there once finalize syncs it. Finalize adds it to
  `docs/product/reference/mcp-servers.md`.
- **N62. A lost last attempt can hide an entry-result card.** The card's own event follows the `tool.completed`
  transaction that stores the notice state (N51). A worker that dies between the two leaves the state without the card.
  The next attempt of the Run, a Continue, or a Regenerate shows it again, because the state answers the same user
  message. Only the last attempt of a Run, followed by a new message, loses it. Settings still shows a declared server,
  and entering the Workspace again shows the card of an entry.
- **N63. A 400 to the listen request is no disconnect.** The SDK sends that `GET` before `initialize`, so it holds no
  session id. A session-based server may answer `400` to it, as the protocol says for a missing session id. The client
  took each answer except `405` as a disconnect, so the tools of such a server never reached a Run. The defect is older
  than this change and also affected operator servers. The live check of finalize found it. A `400` to a `GET` that
  names a session is still a disconnect.
- **N64. A second 401 to a request of a session is not lost access.** The MCP example server answers `401`, not the
  `404` of the protocol, for an expired session. The request that closes such a session got two of them, so Stead gave
  a valid grant the state `needs_login`. A request with a session id now keeps the grant as it is. A dead token still
  shows at the next `initialize`, which holds no session id. A grant with no refresh token gets no recovery for such a
  request, because that recovery would itself give the state `needs_login`.
- **N65. An attempt waits for a server that dropped.** Many servers end an idle session after some minutes, so the first
  Run after a pause had none of their tools and gave no reason. The attempt start now waits for the reconnect of an
  owner-scoped server for at most 5 seconds. It waits only when the server was ready and dropped since the last connect,
  so a server that stays down delays one attempt. The wait runs beside the changed-grant wait and ends with the attempt.
- **N66. A pasted header value stays in the refused call.** An owner can paste the value into a Chat, and the model can
  copy it into a tool call. Stead refuses the call but stores its arguments. The message of the owner already holds the
  value, so a redaction of the arguments alone protects nothing.
- **N67. An empty `scope` counts as absent.** Sentry answers a code exchange with valid tokens and `scope: ""`. RFC
  6749 allows no empty scope, but a strict check cost the owner the login, and in a refresh it lost the rotated token.

## Context

Read `proposal.md` for the motivation and the scope. This file records how the owner layers work on top of the operator
layers that shipped, and the threats.

Observed state of `master` at `43aacc3572`:

- The operator part of MCP OAuth shipped as `add-mcp-oauth` (archived 2026-12-19). The code is in `apps/api/src/mcp/oauth`
  (discovery, client registry, installation login, refresh hooks, the connection fetch, revocation),
  `apps/api/src/credential-store` (grant store, registrations, cipher), and `apps/web/app/oauth/mcp` (the callback page and
  the client metadata document).
- `stored_credentials` (`apps/api/src/db/schema/stored-credentials.ts`) allows the service `mcp` with the kinds `oauth` and
  `oauth_client`. It already has the owner grant unique index `stored_credentials_mcp_owner_grant_unique`. Its only RLS
  policy is `stored_credentials_system`, which sees rows with no owner. An owner row can be neither read nor written.
- Every lease, marker, and `needs_login` method of `StoredCredentialRepository` runs in the system lane.
- The callback page shows a completion value for every `state` and never calls the API.
- `TOOL_UNAVAILABLE_REASONS` (`apps/api/src/tools/turn-tool-catalog.ts`) has `auth` and `name_collision`.
- `runOrigin` (`apps/api/src/db/schema/chats.ts:346`) is `owner` or `agent`.
- Every Workspace MCP server runs on its Machine. The daemon accepts only `type`, `url`, and `headers` on a remote entry
  (`crates/machine-mcp`).
- The step-cap notice is a display-only part, `data-cap-notice`. `model-call-finish.ts` writes it, request assembly omits
  it (`context-injection` "Stored parts cross a minimal SDK conversion boundary"), `search-projection` excludes cap notices,
  and `tool-cap-notice-part.tsx` renders it.
- `tldts` 7.4.6 is in `pnpm-lock.yaml` only as a dependency of `tough-cookie`, under `jsdom`, a test dependency. No
  workspace lists it. The shipped `hostsDiffer` in `installation-login.ts` compares hosts by subdomain, not by
  registrable domain.

## Goals / Non-Goals

**Goals:**

- An owner can use a remote MCP server that needs OAuth from a Workspace file or from their own Settings list.
- One grant for each owner, resource, and issuer, on the owner RLS lane, with the shipped refresh rules.
- No owner Credential leaves the hub, and none is used outside a Run attempt of that owner.
- A repository cannot attach a standing owner grant without the approval of the owner.

**Non-Goals:**

- Owner-declared stdio servers, and OAuth for stdio servers.
- Servers that only the network of a Machine reaches. They keep static headers.
- Org-unit grants and per-owner grants on operator servers.
- Any use of an owner Credential by a schedule, a monitor, or an automation.
- A change to the operator flag of `mcp:login` (OQ18).

## Decisions

### D2. Owner grants refresh on the owner lane, and the wrapper refuses requests outside an attempt

The shipped wrapper and refresher (archived D2) apply unchanged to owner grants, with two additions.

1. **Owner-lane store methods.** `owner-grants` adds owner-lane variants of `takeRefreshLease`, `renewRefreshLease`,
   `markExchangeStarted`, `clearExchangeStart`, `releaseRefreshLease`, `replacePayload`,
   `markAbandonedExchangeNeedsLogin`, `markNeedsLogin`, and `findById`. They run under `runAs(owner)`. The refresher and
   the wrapper choose the lane from the holder of the grant. The system policy is not widened.
2. **Outside an attempt.** For an owner-scoped server, the wrapper refuses every request except the close of the
   transport, with no token and no refresh. This covers the SSE re-GET that `@ai-sdk/mcp` schedules on its own timer.
   The same wrapper attaches an owner header value (D10), so the rule covers every authentication mode.

Alternative: close the transport at attempt end. It also works, but the wrapper rule is one check that covers timers the
library owns.

### D3. The hub opens a Workspace OAuth entry; the Machine still reads and resolves it

The Machine keeps reading `.mcp.json` and `.stead/mcp.json` and resolving interpolation from its own environment. For a
remote entry with `oauth`, `mcp.servers` also returns the resolved URL and the OAuth flag. The hub builds its own connection through the admitted fetch (archived D5, source
`workspace`) and the wrapper. It sends no `mcp.open` for that entry.

- The Machine never holds a token, a client secret, or an authorization URL. Model-run `bash` shares the OS user of the
  daemon.
- A Workspace entry with `oauth` carries no header. The Machine would have to send resolved headers to the hub, which
  moves a Machine secret to the hub for no use.
- A server that only the Machine reaches fails at the hub. There is no fallback to the relay, because that path has no
  token.
- No interpolation in the URL (F8). The Machine refuses a remote entry with `oauth` whose URL holds an interpolation token
  anywhere, a `:-default` fallback included. It reports the entry unavailable with a configuration diagnostic and does not
  report the URL. An interpolated value is protected, but the hub shows the resource origin on the card and in the
  Connect response, and stores it in the `resource` column of a grant and a binding. Redaction and display cannot both
  hold for one value, so no protected value enters an OAuth URL. This also removes the `protectedValues` wire field and
  the Sentry span redaction that an earlier revision needed.
- Wire change: `McpServerEntry` gains `url` and `oauth` for such entries (`packages/machine-protocol`,
  `crates/machine-protocol`). `crates/machine-mcp` and `packages/mcp-workspace` accept `oauth` in the remote shape. Machine
  and hub ship from one tree, so the specs add no version negotiation. An older daemon rejects the field as unknown, and
  the entry is unavailable with that diagnostic.

### D4. The owner lane on `stored_credentials`, and the header row

`owner-grants` adds, in one migration:

- an owner policy on `stored_credentials` (`owner_user_id = app.current_user_id`, `using` and `with check`);
- a re-key policy on owner rows, gated on its own marker `app.credential_rekey`. Only `credential:rotate-keys` sets that
  marker. The shipped system marker `app.credential_system` alone still sees no owner row;
- one key-id aggregate function (SECURITY DEFINER, pinned `search_path`, key ids only), with the provisioning catalog
  assertion of `apps/api/src/db/AGENTS.md` P3;
- the purge function of H2 (SECURITY DEFINER, owned by `app_rls`, pinned `search_path`, EXECUTE revoked from `PUBLIC` and
  granted to `app`). The function raises an error unless the purge marker `app.credential_purge` is set. It also raises an
  error when an identity or the system marker is set. Only the purge command sets the purge marker;
- `GRANT SELECT, DELETE ON stored_credentials TO app_rls` (N2). Migrations grant table privileges to `app_rls`
  explicitly, and `app_rls` has none on this table today. A SECURITY DEFINER function runs with the privileges of its
  owner, so without the grant the aggregate and the purge fail with `permission denied`. `SELECT` serves both functions,
  and `DELETE` serves the purge. `app_rls` gets no other write privilege.

The startup key check moves to the aggregate. Rotation re-encrypts owner rows through the re-key policy. The purge refuses
to run with no configured key or an unreadable configuration, is a dry run unless `--confirm` is given, and passes the
missing key ids explicitly. A provisioning catalog test asserts the privileges of `app_rls`: it holds no INSERT, UPDATE,
or DELETE on any table, except DELETE on `stored_credentials`. It also asserts that the purge deletes only rows whose
`key_id` is in its argument. Each command sets its marker transaction-local, with `set_config(name, '1', true)`, as
`stored-credential.repository.ts` sets the system marker (N4). A source test asserts that only the purge command sets
`app.credential_purge`, that only the rotate command sets `app.credential_rekey`, and that each call passes `true`.

Why a marker and not a separate role (F2). The finding offered both. Every request runs as `app`, and `app` sets
`app.current_user_id` itself, so code that runs as `app` can already act as any owner. Row-level security here stops a
wrong scope in Stead's code. It does not stop a compromised `app` session. A role that only the CLI uses would need a
second login role and a second connection URL in every deployment. Today only `pnpm db:provision-rls` uses another role,
the local superuser. The marker gives the same protection against a wrong code path at no operator cost:

- A request path cannot call the purge, because no request path sets the marker.
- The function refuses a call under an owner identity or under the system marker.

Residual: code that runs as `app` can set the marker and pass every key id. L12 accepts the marker without a role
(OQ22).

The header row (L3, `owner-servers`) is a new kind of the service `mcp`:

| Row                | `service` | `kind`         | `owner_user_id` | `resource`          | `issuer` | `name` |
| ------------------ | --------- | -------------- | --------------- | ------------------- | -------- | ------ |
| Owner grant        | `mcp`     | `oauth`        | set             | set                 | set      | null   |
| Owner header value | `mcp`     | `header`       | set             | the declared origin | null     | null   |
| Registration       | `mcp`     | `oauth_client` | null            | null                | set      | null   |

- The shipped check `stored_credentials_mcp_shape_check` requires an issuer for every `mcp` row. The migration replaces it
  with one check for each kind: `oauth` and `oauth_client` keep their shape, and `header` needs an owner, a `resource`,
  a null `issuer`, a null `grant_generation`, and a null `name`. The kind check gains `header`.
- `resource` holds the origin of the declared URL. The cipher already binds `resource` and `issuer` for `mcp` rows, so a
  header row copied to another origin fails to decrypt. No cipher change is needed.
- The declaration row references its header row by id. A delete of the declaration deletes the header row in the same
  transaction, because a header value belongs to one declaration, unlike a shared grant.
- The purge can delete a header row that a declaration references (F7). The foreign key is `ON DELETE SET NULL`, so the
  declaration stays and its header reference becomes null. Its server is then unavailable with the new reason
  `header_missing`, which means that the value was removed and must be entered again. Settings shows the declaration
  with "Value removed. Enter it again." The owner enters a new value with an update. No login fixes it, so the reason is
  not `auth`.
- The payload holds the header name and the value. A codec for the kind `header` joins rotation and the purge counts.

Alternative: a separate owner secret table. Rejected by L3, which names `stored_credentials` and its cipher.

### D6. Owner logins: the `o.` branch, the login row, and the fences

The callback page gains the owner branch. With a signed-in session and a `state` that starts with `o.`, it calls
`POST /mcp/oauth/complete` with `code`, `state`, `iss`, and the path segment. The API finds the login under the session
identity and completes it. When the API finds no login, the page shows a failure that tells the owner to sign in and
select Connect again. It shows no completion value and never the `code` (F11). The page shows the result and, for a Workspace login, links back to the Chat. A link to
Settings appears from `owner-settings` onward. An `i.` state still shows the completion value and sends nothing. The prefix
only routes the page: a forged `o.` state finds no login.

A Connect request (`owner-logins`) names a Workspace entry of a Chat, a binding, or a declaration. For a Workspace entry,
the API takes the Machine and the root from the `chats` row; for a binding, from the binding row. It reads the entry from
the Machine. It runs discovery and, when needed,
client registration (C2), applies the origin rule of the archived D6, stores the login row, and returns the
authorization URL with the server name, the resource origin, the issuer host, the requested scope, and the warning of D12.
That response is the one place where a `state` reaches owner output (C3). The URL is never logged, never put in a Run
event, and never put in the entry result.

`mcp_oauth_logins` holds, for an owner login: `state_hash` (SHA-256 of a 256-bit random state, unique), the owner, the
exact and canonical resource, the exact issuer, the redirect URI, the client id, the row id and row version of a stored
registration, the sealed PKCE verifier, the definition digest and its key id, the row id and `grant_generation` of the grant of its key or
the fact that none existed, the binding target for a Workspace login, the expiry (10 minutes), a claim marker, and the
server name for display. It has enabled and forced RLS with an owner policy and no system policy. A start request deletes
the expired rows of its own owner.

Completion, in order:

1. Claim the row in one statement (an update of an unclaimed row, returning it). A second completion fails before it sends
   a code. A completion that fails after its claim deletes its row.
2. Compare the definition digest. A Workspace login reads the entry again through the Machine.
3. Check `iss` and the callback path as the shipped completion does.
4. Exchange the code outside any transaction.
5. In one transaction: delete the claimed login row, check the recorded grant state (the shipped `store_conflict` fence),
   write the grant, and write the binding for a Workspace login. The transaction fails and writes nothing when the login
   row is gone.

Two disconnects fence a pending login through step 5.

- A binding disconnect deletes the login rows of its target, resource, issuer, and digest, then the binding (round 6).
- A grant disconnect deletes, in one transaction, the login rows of its owner, resource, and issuer, every binding of
  that owner, resource, and issuer, and then the grant (C1, L8). Every repository then needs a fresh Confirm after the
  next login. A binding left without its grant would attach the next grant of that key to a repository with no new
  approval of the owner. This also closes the
  accepted limit of the archived round 9 for owner logins. That limit is a login that started with no grant, completed
  after a second login stored a grant and the owner disconnected it. Its row is gone, so step 5 fails.

The purge of a removed key is not a disconnect, and it deletes no binding (L10). The owner approved the entry and digest
of each binding, and the operator removed the key, not the owner. Only a binding confirmed under the new first key can
survive while its grant stayed under the removed key. The next login of that key then applies it with no new Confirm.
`owner-logins` records this residual in the threat model.

Both disconnects lock the login rows first, so a completion and a disconnect run one after the other. A disconnect before
step 5 makes the completion fail. A disconnect after it removes what step 5 wrote. The tokens of an exchange that loses the
race are sent for revocation, best effort, and are never stored.

### D7. Owner Credentials stay inside Runs of an owner origin

- Only Runs whose origin is `owner` or `agent` use an owner grant or an owner header value, or start an owner-declared
  server. A job-notice Run takes the origin of the Run that started the job. A type-level exhaustiveness check over
  `RunOrigin` fails to compile when a new origin has no decision.
- An owner-scoped server is an owner-declared server, or a Workspace entry with `oauth` that the hub opens. Its client set
  runs no background reconnect, no periodic discovery, and no refresh outside a Run attempt. At attempt start, an
  unavailable server that is not in `auth` starts one reconnect without a wait. A server in `auth` reconnects only for a
  changed grant, with the 30-second wait. A stopped changed-grant reconnect stays pending (round 6).
- Four owner requests run outside a Run (C2): the discovery and the client registration of a Connect, the code exchange of
  its completion, and the revocation of a disconnect. None sends a stored token or a header value to the MCP server.
  Discovery reads metadata only, and the shipped "A server without a grant discovers once" stays a Run-time rule.
- F10 names the two exceptions in the specs. The code exchange and the revocation use owner Credential material outside a
  Run: the verifier and client of a login, and the token that a disconnect revokes. The Connect discovery changes no
  client set, so the rule that an owner-scoped client set never discovers again outside an attempt still holds.

### D8. Grant binding, the answer to the confused deputy

A Workspace server and an owner-declared server share one grant when they name the same resource and issuer. A cloned
repository whose `.mcp.json` names a server that the owner already granted could otherwise drive that server with the
standing grant, through instructions hidden in the repository. Offer eligibility and `tools.permissions` still gate every
call. But an operator who wrote `mcp__<name>__*` for one server has not agreed that a repository can attach an owner grant
to it.

So a Workspace entry with `oauth` uses an owner grant only when a binding of that owner applies. A binding is
`(owner, Machine, root path, resource, issuer)` with the definition digest of the entry, read from
`chats.workspace_root` and `workspace_executor_id`. It applies only when all of them match, so a changed entry or another
root needs a new confirmation. The owner confirms from the entry card in the Chat, on the entry result or on a login notice (L7). The confirm request reads the Machine
and the root from the `chats` row and the entry again from the Machine, and the digest must equal the one that the card
showed. The card shows the server name, the resource origin, and the issuer host. The digest and its key id travel only
in the confirm request and in the login card. The card travels as a display-only part and in its owner's Run event.

The digest key (F3). The shipped `definitionDigest` (`apps/api/src/mcp/oauth/definition-digest.ts:28-31`) derives its
HMAC key from `ring.primary`. A binding persists its digest, so with that rule a key rotation would void every binding.
A login row and a binding therefore store the key id with the digest. A new digest uses the first key, and a check uses
the key that the stored key id names. A rotation that keeps the old key keeps every binding. Removing the old key voids
the bindings under it, and the card offers Confirm again. The unique key of a binding includes the digest key id. A
confirmation deletes the earlier bindings of its target that match the same entry under their own key, or whose key is
gone, so a confirmation after a rotation leaves one row. Re-stamping a binding at use was rejected: it adds a write to
the request path for a state that a Confirm already repairs. A new login for that entry writes the grant and the binding
together. Owner-declared servers need no binding: the owner declared them.

The wrapper checks the binding on each request, so a disconnected binding stops the next request without a restart of the
client set. C4 adds one more check at that point. When the id of the entry equals an operator server id in any ASCII
case (F13), no binding applies, the request carries no token, and the entry is unavailable as `name_collision`. The confirm request
already refuses such an entry, but an operator can add the server after the confirmation, and the configuration changes
only at a process start, so the check at use is the one that holds. This also means a Workspace entry with `oauth` never
shadows an operator server (S6): a shadow would attach an owner grant to the permission groups of the operator server.

Accepted residual (unchanged from E3): a different repository at a bound root path, with an identical entry, inherits the
binding. It reaches only the server that the owner approved, with the same URL and settings. Claude Code has the same
property for each project directory.

### D9. Owner-declared servers run like Workspace servers, keyed by owner

An owner-declared server needs an owner Credential, so it cannot live in the process-wide runtime. It joins the per-Chat
client set machinery of Workspace servers: started at a Run start, keyed by Chat and the declaration generation (a counter
on the declaration list of the owner), stopped after 30 minutes idle, never started in a `read-only` attempt, and
discarded when the generation changes. A Chat with no Workspace gets the owner set alone.

- **Eligibility.** The declaration offers the server. A group with `reject: true` still removes a tool.
- **Calls (OQ2).** With `mcpOwnerServers.allowCalls` off, a call in `default` mode needs an accepting group. With it on, a
  call to a declared tool that has no group counts as a whole-tool allow with the reason `owner_server_allow`. A group for
  that id governs instead. `PermissionDecisionReason`, the allow-only exclusion of `PermissionRejectionReason`, and
  `PERMISSION_REASONS` gain the reason. The operator page states that the switch trusts every server that owners declare.
- **Names (OQ3).** A declared name equal to an operator server id in any ASCII case is refused at save. A Workspace server
  with the id of a declared server is unavailable as `name_collision`. An operator server added later with a declared id
  wins, and the declared server is `name_collision` at its next client start.
- **Modes (L3).** `oauth`, `none`, or `header` (D10). A URL uses `https` in every mode. Each connection gets the fixed
  refusal set with no exemption (F9). `mcpOAuth.privateHosts` exempts only an authorization-server request of an
  `oauth` declaration, so an owner cannot reach a private host that the operator listed for a login.
- **Settings.** Declarations, grants, and bindings are listed apart. Deleting a declaration keeps its grant, because
  another declaration can use it, and deletes its header value, because nothing shares it.

### D10. The owner header value

- **Write-only.** The declaration API accepts the value on create and on update. Every read returns the header name and a
  `valueSet` flag. The value joins the protected values of the server when the set starts, so an echo in a result is
  redacted.
- **Origin.** The wrapper attaches the header only to a request to the recorded origin. The guarded fetch refuses
  redirects. The value never goes to a Machine, because owner-declared servers are hub-only.
- **Origin change (S2).** An update that changes the origin must carry a new value, or Stead refuses it. The purge can
  already remove a value (F7, reason `header_missing`), so a "value missing" state exists. Refusing keeps an owner edit
  from entering that state by accident: only the purge enters it, and an edit with a new value leaves it.
- **Names (S7).** `Authorization` or an `X-` name, compared case-insensitively, and a valid field name. Hop-by-hop names
  cannot pass that prefix rule, and the rule refuses them anyway. The reserved `X-` names are the proxy and override
  headers that an intermediary or a server framework trusts: `X-Forwarded-*`, `X-Real-IP`, `X-HTTP-Method-Override`, and
  `X-Method-Override`. The value has no control character and is at most 8 KiB.
- **A rejected value.** A 401 to a header server follows the shipped reconnect rules for a remote server with a static
  header, inside attempts only (D7). It is not lost access, and the server does not get `auth`, because no login can fix
  it. The owner replaces the value in Settings.

### D11. The login notice carries the login card (L7)

L4 asks for a notice that only the owner sees. No existing carrier gives that. The glossary defines a context item as
model input on the context rail. "Owner-only" context items exist, for example the recency digest, but owner-only means
private to the owner: the model still reads them (`chat-recency-digest`).

So the carrier is a new display-only part on the stored reply, the login card. It travels the path of the step-cap
notice, with two duties. The attempt adds the part to its in-memory parts list, as `model-call-finish.ts` adds the cap
notice to the collector. The attempt also appends a Run event for the card in the dispatch transaction, after
`model.requested` (`attempt-dispatch.ts`), so the notice state and the event commit together (L5). Each step write then
stores the list, and the event streams the card to the open Chat without a reload. The event-to-part mapping of
`assistant-transcript.ts` rebuilds the card when a transcript is read from events. A Continue replays the kept card
through `kept-parts-events.ts`, as it replays a cap notice. `run_events` has an owner policy, and the public share reads
no Run event, so the event reaches only the owner.

The dispatch transaction does not write the card into the stored reply (N1). Dispatch resets the reply parts to `[]`
(`resetRunningReply` in `attempt-dispatch.ts`, `upsertRunningReply` in `running-reply-repository.ts`). Each step write
then replaces every part with the in-memory list (`updateRunningReplyParts`, called from `attempt-run-records.ts`). A
card written at dispatch would be lost at the first step write. The notice state would still record it, so the no-repeat
rule would suppress it for good.

Request assembly keeps text, reasoning, `data-context`, and tool parts and drops every other part
(`StoredReplyProjection.appendPart` in `apps/api/src/chats/context-builder.ts`), so a new part type stays out of model
input with no change to the builder. AGENTS.md needs a spec for any omission from replay, so `context-injection`
declares the card display-only (L7). The layer adds tests for the other readers: compaction input, the search projection
(which names cap notices explicitly), recall, the public share, and shared forks.

One part type serves the entry result and the notice (L7):

- **Workspace entries.** An entry with `oauth` needs an action when it has no grant, when its grant is `needs_login`, or
  when a usable grant exists and no binding applies, a changed digest included. The card shows the server name, the
  resource origin, the issuer host from the recorded grant key, and the L5 warning when it applies. It offers Connect or
  Confirm. A Confirm card holds the digest and its key id. Confirm from a notice follows D8: the Machine and the root
  come from the `chats` row, the entry is read again, and the digest must match the card.
- **When.** At each Run attempt, before its first model request. The attempt adds the card to its parts list and emits
  its Run event. The dispatch transaction writes the notice state and the event, and no card into the stored reply. The
  root can come from Chat creation, a Project start location, an owner fork, or an entry. An entry during the Run shows
  the card on its entry result instead, and the notice state records it.
- **Owner-declared servers** keep the L4 notice: the server name, the reason, and a link to Connect in Settings. The web
  client builds the link, so the stored part holds no URL.
- Settings still offers Connect on a binding (S4), for a lost grant outside a Chat.

No repeat (F4). The rule needs a store, because client sets are per process and stop when idle. The store is a new
column `chats.mcp_login_notices`, a map from server id to the action of the last card and, for Confirm, its digest and
key id. The `chats` row already has forced RLS with an owner policy, and single-flight leaves one Run that writes it.
The dispatch transaction writes the map, and the attempt adds each card that it recorded to its parts list. An attempt
that dispatches nothing writes neither. An entry-result card is recorded in the transaction that stores the tool result
of that entry. Each entry also records the reply message that holds the card (N8). A retry, a Continue, and a Regenerate
all reset that one row (`upsertRunningReply` in `apps/api/src/chats/running-reply-repository.ts` sets `parts` to `[]`,
keyed on `in_reply_to`). So each attempt that writes a reply row adds again each card that the map records for that
reply message. One card per server (M1). A Continue keeps the parts up to the last settled tool part
(`continue-kept-parts.ts`), seeds the collector with them (`run-execution.service.ts`), and the finalizer joins the kept
and rebuilt parts (`run-reply-finalizer.ts`). A kept card plus the re-add would make two cards, and a kept Confirm card
can hold a stale digest. So a reply holds at most one card for each server, and the re-added card replaces a kept card
for that server. The rule applies at the collector seed and at the finalizer merge, and to an entry-result card that a
retry re-adds. A delivery at a step boundary (`deliverStartedCallBoundary` in `wake-boundary.service.ts`) resets the
reply without a dispatch. Its closed reply holds the kept parts of the wake checkpoint, which hold a card only before
the last settled tool part. So the delivered segment re-adds the recorded cards under the same rule, with their events
in the delivery transaction (L4). A later Run on another turn adds none for an unchanged entry. A new card is added when
the server has no entry or the entry differs. An entry is removed when an attempt connects the server, or when the
server leaves the declarations or the Workspace. An owner fork starts with an empty login-notice state (N5).
`ChatInheritedValues` in `chats-repository.ts` names each copied column, and the new column is not one of them. Deriving
the state from stored parts was rejected: the parts do not record that a server left `auth`. The map can carry the reply
id: `resetRunningReply` gets the row from the upsert in the dispatch transaction, and `in_reply_to` is unique, so the
answered user message id names the same row. A Regenerate keeps the card because it replaces the reply in place
(turn-actions D7) while the server still needs the same action. Keying on the Run missed that case, since a Regenerate
is a new Run.

The model does not see the card (F5). The shipped tool-availability record is keyed by tool id, so it cannot name a server
that never connected: an owner-scoped server that is `auth` from its first attempt has no tool id. `tool-calling` is
modified so the record holds one server entry for such a server, and the reminder names the server with the reason
`auth`. The card, its action, its digest, and its link are what the model never sees. "Nothing waits" means that no Run
waits for a login. The bounded 30-second wait of a changed grant (E2) is a wait for a reconnect after a login, and it
stays.

Alternatives: a Run event with no stored part, which the transcript would have to read for finished Runs; or a card on
the triggering user message beside the availability reminder, which would put an owner action inside the owner's own
message.

### D12. The mix-up warning and the accepted risks for untrusted metadata

The operator layers close the case where the authorization URL that Stead shows names an honest server H while the code
goes to the attacker's issuer X: a registered client needs one origin for both endpoints, or `iss` support (archived D6,
round 7). Two cases stay open:

- X's own authorization endpoint relays the browser to H with a client that the attacker registered at H with Stead's
  redirect URI of X. Both endpoints of X share an origin, the code reaches Stead on X's path, and Stead sends it to X.
- X's metadata names H for both endpoints and registers the attacker's client at H. Stead stores H's tokens under X's key.

For operator servers they were accepted in round 8, because the operator chose the server. For Workspace and owner sources
the metadata is untrusted, and L5 accepts them too. The defense is the consent page at H, which names the attacker's
client, plus the warning:

- `owner-logins` adds a `tldts` 7.4.6 catalog entry to `pnpm-workspace.yaml` and lists it in `apps/api`. The lockfile
  already resolves that
  version through `tough-cookie`, so no new package enters the lockfile. `tldts` reads the Public Suffix List and returns
  the registrable domain. A hand-written suffix rule would be wrong for `github.io`, `co.uk`, and the private section of the
  list.
- An IP literal, or a host with no registrable domain, is its own registrable domain.
- The warning names the issuer host and the resource host and comes before the URL.

What the warning does not do (moderate confidence). In the first case the resource, the issuer, and the authorization URL
can all be on the attacker's domain, so no warning shows, and only the consent page at H names the wrong client. The
warning helps when a declaration names an honest-looking resource whose metadata sends the login to another domain. The
threat model records both cases as accepted risks for Workspace and owner sources, in `owner-logins`.

## Prior art

The archived prior-art table (pins: OMP `can1357/oh-my-pi@14e9165497a8`, OpenClaw `openclaw/openclaw@998cf64a54e`,
LibreChat `danny-avila/LibreChat@b3701195f6`, LiteLLM `BerriAI/litellm@37d77a6bf3`, Open WebUI
`open-webui/open-webui@f8e9e6cef5`, and the Claude Code MCP docs) stays the evidence for the shipped mechanisms. Rows that
concern this change, still true at those pins:

| Decision                         | Reference finding                                                                                                                                                                                                                               | Cite                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Grant binding (D8)               | Claude Code: a project-scoped server needs a per-project approval, which `claude mcp reset-project-choices` resets, and sign-ins are stored per endpoint (docs only). OMP lets a project `mcp.json` use the user's credential with no approval. | Claude Code docs `code.claude.com/docs/en/mcp`; OMP `oauth-credentials.ts:47-69`                             |
| Placement (D3)                   | OpenClaw's node host skips OAuth servers. OMP's broker keeps refresh tokens, but the access token reaches the client. Stead sends none to a Machine.                                                                                            | OCL `node-host/mcp.ts:470-472`; OMP `packages/ai/src/auth/types.ts:275-287`                                  |
| Use outside Runs (D7)            | OpenClaw gives scheduled work no account tools. LibreChat refuses only the interactive sign-in and uses a grant unattended, as Open WebUI automations do. Stead refuses any use outside a Run.                                                  | OCL `agents/agent-bundle-mcp-harness.ts:407-420`; LC `unattended.ts:4-12`; OW `utils/automations.py:800-807` |
| Callback identity (D6)           | OpenClaw completes on its own origin with `state` as identity and documents a login-CSRF gap. LibreChat binds completion to the user. Stead binds it to the session.                                                                            | OCL `gateway/mcp-oauth-callback.ts:105-130`; LC `callback.ts:52-83`                                          |
| Abort on a changed definition    | LibreChat aborts a callback when the server definition changed (`server_changed`).                                                                                                                                                              | LC `target.ts:98-107`                                                                                        |
| Call switch `owner_server_allow` | No reference has it. Stead's own design, so tasks carry its negative tests.                                                                                                                                                                     | none                                                                                                         |

Header values, source-checked before `owner-servers` (L19, OQ21):

- **LibreChat** (`danny-avila/LibreChat@f445c04b7367`). A per-user API key of a stored server is bound to one header that
  the server generates: `Authorization` with `basic` or `bearer`, or one `custom_header` (`userApiKeyHeader` and
  `getBoundUserApiKeyVariable` in `packages/api/src/mcp/registry/binding.ts`). `filterUserApiKeyHeaders`
  (`packages/api/src/mcp/headers.ts`) strips the reference from every other header, `oauth_headers`, and
  `requestHeaders`. The stored variable is named by a hash of the request boundary (`getApiKeyBindingFields`: the
  normalized URL, the transport, the proxy, and the header type and name), so a change of any of them strands the value
  and the user enters it again. A read returns only `authValueFlags` booleans (`api/server/routes/mcp.js`), and values
  are stored encrypted. It binds the full URL because other users with update rights can edit a shared server (the OBO
  lockdown in `api/server/controllers/mcp.js`).
- **Claude Code** (docs only, `code.claude.com/docs/en/mcp`, read 2026-12-21). Static `headers` and `--header` are
  plaintext configuration sent to the configured URL. `${VAR}` expansion reads credential variables as empty toward a
  remote server, and outputs show a reference by name or `[REDACTED]`. A configured `Authorization` header that gets a
  401 or 403 is a failed connection, not an OAuth fallback. `headersHelper` runs a command at each connection, only
  after the folder is trusted. Nothing binds a value to an origin, and no store is write-only.
- **Verdict (moderate-high confidence): no defect** in the write-only value and origin rule of D10, the notice of D11, or
  the warning of D12. D10 binds the origin, not the full URL. That is enough here, because only the owner can edit a
  declaration (owner row-level security), unlike the shared servers of LibreChat. D10 is stricter than Claude Code, and
  "A header server gets a 401" matches its rule. No reference was found for the registrable-domain warning of D12 or
  the display-only login notice of D11. They stay Stead's own designs, each with a negative test.

## Threats

Each row has a mitigation and a test in `tasks.md`. T2, T3, T5, T6, T11, T14, T15, and T16 are the shipped rows of the
archived design. They apply to owner logins with the owner tests named here.

| Threat                                                                                        | Mitigation                                                                                                                                                                                                            | Test               |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| T1 Confused deputy: a cloned `.mcp.json` names a server the owner already granted             | Grant binding per Machine and root path with a definition digest (D8). Accepted residual: a different repository at a bound root with an identical entry inherits the binding                                         | 3.2, 3.4           |
| T7 A token reaches a Machine, where model-run `bash` shares the OS user                       | The hub opens OAuth entries (D3); `mcp.servers` carries a URL with no interpolated part, never a header or token                                                                                                      | 3.1                |
| T8 One owner uses, lists, or disconnects the grant, login, binding, or declaration of another | Owner RLS lane, enabled and forced, fail closed; every service call runs `runAs(owner)`; no operator read path                                                                                                        | 1.2, 1.3, 2.3, 4.5 |
| T13 The startup key check or an operator command exposes owner data                           | One aggregate returns key ids only; the purge matches `key_id`, returns counts, and needs its own marker; re-key has its own marker; status commands list no owner row                                                | 1.2, 1.4, 1.5      |
| T19 Another owner reads, uses, or overwrites a header value                                   | Header row on the owner lane; write-only API; owner-scoped update; negative isolation test                                                                                                                            | 4.2, 4.5           |
| T20 A header value reaches another origin or a Machine                                        | Origin bound in the row and in the associated data; header only to the recorded origin; no redirect; hub-only servers; origin change needs a new value                                                                | 4.2, 4.3           |
| T21 The login notice puts login material in the Chat or in model input                        | Display-only login card declared in `context-injection`; no URL stored or streamed; digest only on a Confirm card and its owner Run event; omitted from request assembly, compaction, search, recall, share, and fork | 5.1                |
| T22 A completion after a disconnect stores the grant again (C1)                               | Grant and binding disconnects delete the login rows of the key first; a grant disconnect also deletes its bindings (L8); the final transaction fails without its row                                                  | 2.4                |
| T23 A repository attaches an owner grant to the permission groups of an operator server (C4)  | No binding applies to an entry whose id equals an operator server id, checked at each request; such an entry is `name_collision`                                                                                      | 3.2, 3.4           |
| T24 Mix-up through untrusted metadata of Workspace and owner sources                          | The shipped origin rule and `iss` rules; the registrable-domain warning; two cases accepted as risks in the threat model (D12)                                                                                        | 2.4, 2.6           |
| T25 A purge keeps a binding that the next login of its key applies                            | Accepted (L10): only a binding confirmed under a new first key survives; a binding under the removed key is void (S9); recorded in the threat model                                                                   | 2.5                |

`docs/product/threat-model.md` changes in the layer that ships the behavior: `owner-grants` (the owner lane and the two
system-lane exceptions), `owner-logins` (owner logins, the Connect response, the two accepted mix-up risks, and the binding
that a purge keeps, L10),
`owner-workspace` (Workspace OAuth and the confused-deputy residual), and `owner-servers` (owner-declared servers and the
header value). The proposal layer does not edit it.

## Risks / Trade-offs

- The change has five implementation layers, two of them from splits (S1). Each revised estimate is 2,400 to 3,000
  lines, so up to ten pull requests can follow if every layer splits at its seam (L9). `owner-grants` and `owner-logins` ship owner
  rows and an owner login API that no server uses until `owner-workspace`.
- A new hub egress path for Workspace and owner URLs. The fixed refusal set limits the MCP server URL to public
  addresses with no exemption, so a private-network Workspace or owner server with `oauth` cannot be used (F9, OQ23).
  `mcpOAuth.privateHosts` exempts only authorization-server requests. A wrong entry exposes that authorization server to
  metadata that a repository or an owner chooses.
- `mcpOwnerServers.allowCalls` on lets every declared tool run in `default` mode without a group. The operator page says
  so. Off is the default.
- A header value is a static secret that never refreshes. A leak at the server side is outside Stead.
- The registrable-domain warning cannot see a relay inside one domain (D12). The consent page at the honest server is the
  remaining defense.
- `owner-workspace` shows the login card on the entry result only (L11). A Chat whose Workspace root came from Chat
  creation, a Project start location, or a fork has no card until layer 5 (`owner-notices` if it splits) adds the notice. Its server stays
  unavailable as `auth`, so this gap fails closed.
- A purge keeps the bindings of the grants that it deletes (L10). So a binding confirmed under a new first key can
  survive while its grant stayed under the removed key. That binding applies to the next login of that key with no new
  Confirm.
- A daemon older than `owner-logins` reports an OAuth entry as unavailable with its unknown-field diagnostic.

## Migration Plan

Pre-launch, so no compatibility paths. `owner-grants` adds the owner policy, the re-key policy, the key-id aggregate,
and the purge function on `stored_credentials`, and grants `app_rls` `SELECT` and `DELETE` on that table. `owner-logins`
adds `mcp_oauth_logins` and the grant binding table, each with forced RLS and an owner policy. `owner-servers` adds the
declaration table and the `header` kind with its checks. Layer 5 (`owner-notices` if it splits) adds the column
`chats.mcp_login_notices`, and `owner-workspace` adds none. Each migration is transactional and idempotent, with `FORCE
ROW LEVEL SECURITY` restored after generation. Rollback of a layer drops its migration on a disposable database. The
live instance is not reset without Leo's agreement.

## Open Questions

OQ1 and OQ2 were decided on 2026-12-16 (grant binding, and the operator switch). OQ3 stands as written (D9). OQ8 is
settled by L6, with the layout as a design step in `owner-servers`. OQ5, OQ7, OQ9, and OQ11 of the archived change stay
open there. OQ14 to OQ21 are new, from S1 to S7 and the prior-art gap. OQ22 to OQ28 come from the self-review (S8 to
S13). L7 closes OQ17, and L9 closes OQ14. L10 to L12 close OQ16 and OQ22 to OQ28. L15 to L19 close OQ15 and OQ18 to
OQ21.

- **OQ14. Pre-split the layers?** Closed by L9: five layers stay, each with a seam named in `tasks.md`, and a layer
  splits only when its measured diff is over budget.
- **OQ15. Origin change: refuse or clear?** Closed by L15: refuse without a new value (S2, D10).
- **OQ16. Notice carrier.** Closed by L12. L7 makes the notice a display-only part that carries the login card, which is
  the answer of S3 and D11.
- **OQ17. Notice and Settings Connect for Workspace servers.** Closed by L7. A Workspace entry that needs an action gets
  the entry card as its login notice, and Settings keeps Connect on a binding (S4) for a lost grant outside a Chat.
- **OQ18. One host rule for both logins?** Closed by L16: keep the operator subdomain flag now, and move `mcp:login` to the
  registrable-domain rule in a later chore if Leo wants one rule.
- **OQ19. An OAuth entry with an operator id.** Closed by L17: `name_collision`, not a shadow (S6, D8).
- **OQ20. Reserved header names.** Closed by L18: the list of S7.
- **OQ21. Prior art for header values.** Closed by L19: a short source check of LibreChat custom user variables and Claude
  Code headers before `owner-servers` starts, recorded in its PR. It changes no spec unless it finds a defect.
- **OQ22. A role for the purge?** Closed by L12: keep the marker. The purge is gated on a marker, and code that runs as
  `app` can set it (D4). A compromised `app` session can already set any owner identity, so a role adds a second
  connection URL for every operator and closes no path that the owner lane leaves open. Revisit if Stead gains a database
  role per process.
- **OQ23. A private MCP server URL for Workspace and owner sources?** F9 limits the `privateHosts` exemption of these
  sources to authorization-server requests. One reading of the finding would still let a Workspace entry with `oauth` use
  a listed host as its MCP server URL. This revision refuses it, so the MCP server URL of every Workspace and owner source
  gets the fixed set with no exemption. Closed by L12: keep the refusal. A login does not make a repository-chosen URL
  safer to send requests to, and an operator who needs a private server can configure it in `mcpServers`.
- **OQ24. Where do the notice and the server entry ship?** Closed by L11: layer 5, with seams for layers 3 and 5 (S8).
  Layer 3 then merges with Workspace entries from Chat creation, a Project, or a fork that show no card until layer 5.
  Those servers stay `auth`, so the gap fails closed. The alternative moves task 5.1's Workspace part into layer 3, which
  is already about 2,800 lines.
- **OQ25. Re-stamp bindings after a key rotation?** Closed by L12: no (S9). An operator removes an old key rarely, and
  the card offers Confirm. A re-stamp adds a write to every request path for that case.
- **OQ26. The notice store.** Closed by L12: the `chats` column (S10). The row already has forced RLS, and single-flight
  gives it one writer. A separate table would add a policy and an isolation test for the same data.
- **OQ27. A server entry for operator servers too?** Closed by L12: not in this change (S11). An operator server in
  `auth` that never connected is equally invisible to the model today, but changing it is outside #2335.
- **OQ28. Bindings after a purge.** Closed by L10: the purge keeps the bindings. The purge deletes a grant of a removed
  key and leaves its bindings. A later login of that key applies them with no new Confirm. The recommendation was to
  delete them as a disconnect does (L8). Leo accepted the narrow residual of L10 instead.

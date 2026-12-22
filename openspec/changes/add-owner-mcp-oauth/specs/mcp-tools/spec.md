## ADDED Requirements

### Requirement: The hub opens a Workspace entry that turns OAuth on

For a remote Workspace entry with `oauth`, the Machine MUST resolve the declaration and report its URL. The hub MUST open the connection. A URL that the hub cannot reach MUST make the server unavailable.

#### Scenario: The hub connects with the grant

- **WHEN** a Workspace on a Machine declares a remote entry with `oauth` and the owner has a usable grant and a binding
- **THEN** the hub connects to the resolved URL
- **AND** the Machine receives no `mcp.open` request for that entry

#### Scenario: Another entry still runs on the Machine

- **WHEN** the same Workspace declares a second remote entry without `oauth`
- **THEN** the Machine opens that entry as before

### Requirement: The entry result offers Connect and Confirm for a server in the state auth

A Workspace entry result MUST report each server in the state `auth` with that reason. The owner MUST see a login card for each such server with `oauth`. The card MUST show the server name, the resource origin, and the issuer host. It MUST show the warning of "Connect warns when the issuer has another registrable domain" in `mcp-oauth` when it applies. The card MUST offer Connect when no grant exists or the grant has the state `needs_login`. It MUST offer Confirm when a usable grant exists and no binding applies. A Confirm card MUST hold the definition digest and its key id. The model MUST NOT receive the card, an authorization URL, a definition digest, or either action. Stead MUST create the URL only for an authenticated request of the owner.

#### Scenario: The entry result names the reason auth

- **WHEN** an owner enters a Workspace whose OAuth server has no grant
- **THEN** the entry result reports the server as `unavailable` with the reason `auth`
- **AND** the owner sees a card with Connect for that server

#### Scenario: The owner connects from the result

- **WHEN** the owner selects Connect for that server
- **THEN** the response holds an authorization URL for that owner only

#### Scenario: The owner confirms from the result

- **WHEN** the owner has a grant for the resource and issuer of the entry and no binding applies
- **THEN** the card offers Confirm and holds no authorization URL

#### Scenario: A card names another registrable domain

- **WHEN** the resource host is `mcp.example.com` and the recorded issuer host is `login.other.net`
- **THEN** the card shows "Login is handled by login.other.net, not mcp.example.com"

### Requirement: A server that needs a login leaves a login notice

Stead MUST check each owner-scoped server with `oauth` at the start of each Run attempt. It MUST add a login notice for each such server that needs an action of the owner. It MUST add the notice to the in-memory parts list of the attempt, as for the step-cap notice. It MUST also append a Run event for the notice in the transaction that dispatches the first model request, after `model.requested`. That event MUST stream the notice to the open Chat. That transaction MUST NOT write the notice into the stored reply. Each later write of the reply parts MUST store it. The Run MUST continue without that server and MUST NOT wait for a login.

A Workspace entry needs an action when it has no grant, or its grant has the state `needs_login`. It also needs an action when a usable grant exists and no binding applies, also after its digest changed. Its notice MUST carry the login card of "The entry result offers Connect and Confirm for a server in the state auth". This MUST apply whatever set the Workspace root: Chat creation, a Project start location, an owner fork, or an entry.

An owner-declared server needs an action when it is unavailable with the reason `auth`. Its notice MUST name the server, state that it needs a login, and link to Connect in Settings. A notice MUST NOT hold an authorization URL or another login value.

A Confirm from a notice MUST follow "A confirmation reads the entry again" in `mcp-oauth`. Stead MUST take the Machine and the root from the Chat and read the entry again. The digest MUST equal the digest that the card showed.

#### Scenario: A Run continues without the server

- **WHEN** a Run starts and a declared server has no grant
- **THEN** the Run continues with the other tools and does not wait for a login
- **AND** the reply holds one login notice for that server with a link to Settings

#### Scenario: A Chat starts in a Workspace that needs a Confirm

- **WHEN** a Chat starts from a Project start location with an `oauth` entry, and the owner has a grant but no binding
- **THEN** the reply of the first Run holds a login card with Confirm for that entry

#### Scenario: A forked Chat gets its own notice

- **WHEN** an owner forks a Chat whose Workspace has an entry with `oauth` and no grant, and whose login-notice state records a card for that entry
- **THEN** the reply of the first Run of the fork holds a login card with Connect for that entry

#### Scenario: A lost grant of a bound Workspace server

- **WHEN** the grant of a bound Workspace server gets the state `needs_login` during a Run
- **THEN** the reply of the next Run holds one login card with Connect for that server

#### Scenario: The owner confirms from a notice

- **WHEN** the owner selects Confirm on a login card of a notice, and the entry is unchanged
- **THEN** Stead stores the binding, and the next attempt connects the server with the grant

#### Scenario: A changed entry refuses a Confirm from a notice

- **WHEN** the owner selects Confirm on a login card of a notice, and the Workspace file changed after the card was written
- **THEN** Stead refuses the confirmation and stores no binding

### Requirement: A login notice is written once for each needed action

Stead MUST record each login notice in the login-notice state of the Chat, in the transaction that dispatches the first model request of the attempt. The state and the Run event of the notice MUST commit together. The state MUST be the column `chats.mcp_login_notices`. It maps a server id to the action of its last card, and for Confirm to its digest and key id. Stead MUST NOT add a notice for a server whose state has the same action, digest, and key id.

Stead MUST remove the entry of a server when an attempt connects that server. It MUST also remove it when the server is no longer declared or in the bound Workspace. A card that an entry result shows during a Run MUST also be recorded, in the transaction that stores the tool result of that entry. An owner fork starts with an empty login-notice state. The state MUST record the reply message that holds each card. A retry, a Continue, and a Regenerate reset that reply row. So each attempt that writes a reply row MUST add again to its parts list each card that the state records for that reply message. A reply MUST hold at most one card for each server. A re-added card MUST replace a kept card for the same server, so the newest state wins. This applies when the collector is seeded with the kept parts of a Continue. It also applies when the finalizer joins the kept and rebuilt parts. A delivery at a step boundary that resets the reply without a dispatch MUST re-add the recorded cards under the same rule. It MUST append their Run events in the transaction that resets the reply. An attempt that dispatches no model request MUST add no notice and MUST NOT change the state.

#### Scenario: No repeat while the server stays down

- **WHEN** a second Run of the same Chat starts and the server still needs the same action
- **THEN** the reply of the second Run holds no login notice for that server

#### Scenario: A changed digest gets a new card

- **WHEN** a notice offered Confirm for an entry, and the entry changes before the owner confirms
- **THEN** the next Run holds a new card with Confirm for the new digest

#### Scenario: An entry result card is not repeated

- **WHEN** an owner enters a Workspace during a Run, and the entry result shows a card for a server
- **THEN** the next Run start adds no notice for that server while it needs the same action

#### Scenario: A multi-step Run keeps its notice

- **WHEN** a Run adds a login notice, makes three model requests with tool calls, and completes
- **THEN** the stored reply of that Run holds the login notice once
- **AND** the login-notice state records the reply message of that Run for the server

#### Scenario: The notice shows live

- **WHEN** a Run adds a login notice and the owner has the Chat open
- **THEN** the Chat shows the notice from the Run event stream, before the Run ends and without a reload

#### Scenario: A retry keeps one notice

- **WHEN** an attempt dispatched a model request with a login notice, and a retry of the same Run starts
- **THEN** the reply holds one login notice for that server

#### Scenario: A Regenerate keeps the notice of the reply it replaces

- **WHEN** a completed reply holds a login notice, the server still needs the same action, and the owner regenerates that reply
- **THEN** the new reply holds the login notice once

#### Scenario: A Continue keeps one notice

- **WHEN** a reply holds a login notice, the server still needs the same action, and the owner continues that reply
- **THEN** the continued reply holds the login notice once

#### Scenario: A Continue replaces a kept card

- **WHEN** the source reply holds a login card with Confirm and a settled tool call, the entry digest then changes, and the owner continues that reply
- **THEN** the continued reply holds exactly one card for that server
- **AND** that card offers Confirm with the current digest

#### Scenario: A retry keeps one entry-result card

- **WHEN** an entry result showed a card during an attempt, and a retry of the same Run starts
- **THEN** the reply holds one card for that server

#### Scenario: A connected server can get a notice again

- **WHEN** a server had a notice, an attempt connected it, and its grant later gets the state `needs_login`
- **THEN** the next Run holds a new login notice for that server

### Requirement: The login notice is display-only

The login notice and the login card MUST be display-only parts of the stored reply, as `context-injection` declares. The Run event of a card MUST hold only the fields of the card, and no URL. Request assembly and compaction MUST omit them, so the model never receives a card, its action, its digest, or its link. They MUST NOT enter the search projection, recall results, a public share, or a shared fork. The tool-availability context item that the model receives MUST still name the server and the reason `auth` only, as `tool-calling` states.

#### Scenario: The model does not see the notice

- **WHEN** the next Run of the Chat assembles its request
- **THEN** the request holds no text of the login notice
- **AND** the tool-availability context item names the server and the reason `auth`

#### Scenario: A public share omits the notice

- **WHEN** a visitor opens the public share of a Chat that holds a login notice
- **THEN** the share shows no part of the notice

## MODIFIED Requirements

### Requirement: A login applies without a restart

At each attempt start, Stead MUST find each server in the state `auth` whose grant changed, as `mcp-oauth` defines. Stead MUST reconnect each such server, with fresh discovery, before it builds the tool catalog. Stead MUST reconnect these servers at the same time. This rule MUST apply to the shared runtime and to each client set of owner-scoped servers. A `read-only` attempt MUST NOT reconnect an owner-declared server, and it MUST NOT consume its change.

#### Scenario: An operator server connects after a login

- **WHEN** the operator logs in to a server of the shared runtime that was unavailable with the reason `auth`, and a new attempt starts
- **THEN** the attempt connects the server before it builds the tool catalog

#### Scenario: A Workspace server connects after a login

- **WHEN** an owner logs in to a Workspace server that was unavailable with the reason `auth`, and a new attempt starts
- **THEN** the attempt connects the server before it builds the tool catalog

### Requirement: The wait for a changed grant is bounded

An attempt MUST wait for the reconnect of a changed grant for at most 30 seconds, the connect deadline of an MCP client. After that time, the server MUST stay unavailable for that attempt. A reconnect that fails for a reason other than `auth` MUST follow the usual reconnect rules of its client set.

On the shared runtime, the reconnect MUST consume the change when it starts. "Overlapping attempts share the wait" states how later attempts wait. The reconnect MUST continue after the wait. Its result MUST apply to a later attempt, and a later attempt MUST NOT wait again for that change.

For an owner-scoped server, the reconnect MUST stop when the attempt ends. That stop MUST NOT consume the change. The change stays pending until one reconnect connects or fails. At each later attempt start, Stead MUST reconnect a server with a pending change. The attempt MUST wait for it for at most the same 30 seconds. A `read-only` attempt MUST NOT reconnect an owner-declared server, and the change stays pending. The wait comes before the tool catalog, so short attempts cannot stop every reconnect before it can finish.

#### Scenario: A slow reconnect does not hold the attempt

- **WHEN** the reconnect of a changed grant on the shared runtime takes longer than 30 seconds
- **THEN** the attempt continues with that server unavailable
- **AND** a later attempt uses the server after the reconnect completes

#### Scenario: An owner-scoped reconnect stops with its attempt

- **WHEN** the reconnect of a changed owner grant takes longer than 30 seconds and the attempt ends before the reconnect connects or fails
- **THEN** the reconnect stops
- **AND** the next attempt start reconnects the server and waits for it for at most 30 seconds

#### Scenario: Short attempts do not prevent an owner-scoped reconnect

- **WHEN** several attempts in a row end before the reconnect of a changed owner grant connects or fails
- **THEN** each next attempt start reconnects the server and waits for it for at most 30 seconds before it builds the tool catalog
- **AND** Stead sends no request with the owner grant while no attempt is active

### Requirement: Disconnect withdraws tools and reconnect requires fresh discovery

When an MCP client disconnects, Stead MUST atomically withdraw every tool from that server before it schedules a reconnect. Reconnect attempts MUST run in the background and stay single-flight. They MUST reset the attempt counter only after initialization and complete discovery and admission succeed.

For a remote transport, reconnect MUST use AWS Full Jitter. For zero-based failure attempt `n`, Stead MUST sample uniformly from zero through `min(5 minutes, 1 second * 2^n)`. Attempts MUST continue indefinitely while the server stays configured. The exceptions are a server in the state `auth`, which has no reconnect timer, and an owner-scoped server. For a local stdio transport, attempts MUST be bounded as "stdio launch failures retry a bounded number of times" specifies. An unbounded loop there starts a new child process each time. It does not open a socket again. The most common cause is a configuration error that no retry resolves.

A worker attempt that sees the server unavailable or in a reconnect MUST use that runtime state at once. It MUST NOT wait for a reconnect, and it MUST NOT start one. There are two exceptions. The first is a server in the state `auth` whose grant changed, and a server in the reconnect that such a change started. Both follow "A login applies without a restart" and "Overlapping attempts share the wait". The second is an owner-scoped server, which follows its own attempt-start rule below. Reconnection MUST create a fresh client and session. It MUST publish no tool until complete fresh discovery and admission succeed. A timer or cached declaration MUST NOT re-advertise a stale tool.

Every per-server asynchronous operation and callback MUST be fenced by the current lifecycle generation and the exact client identity. A callback from an older client or generation MUST NOT publish or withdraw the current catalog. It MUST NOT close the current client, change current lifecycle state, or schedule reconnect or state work. It can release only resources that it captured from its own stale generation. Runtime shutdown is terminal. It MUST invalidate every current generation and client identity before cancellation and close begin. After shutdown starts, no callback can publish or withdraw a catalog or change lifecycle state. No callback can schedule reconnect or refresh work, even if it captured the formerly current generation.

While ready, each instance-managed server MUST undergo complete discovery periodically in the background. The base interval is one hour with an independent jitter of ±20% for each server, process, and cycle. This gives a delay of 48 to 72 minutes. A stdio server that has settled as unavailable MUST also be scheduled on that same periodic occasion, with the same interval and jitter. Its tick attempts recovery, which is a fresh child process and complete discovery. It does not refresh a catalog that the server no longer has. This interval MUST NOT be operator-configurable in this capability.

A new turn MUST perform no MCP network I/O. There are two exceptions. The first is the bounded reconnect of a server whose grant changed, as "A login applies without a restart" states. The second is the attempt-start connect of an owner-scoped server, as stated below. It MUST bind the latest atomically published catalog at once, even if a refresh is in flight. A successful refresh MUST publish only after complete pagination and admission. Declaration additions, removals, and drift become visible to the next turn after that atomic publication. A discovery failure MUST withdraw the affected server at once. It MUST NOT retain a catalog that is known to have failed.

An owner-scoped server is an owner-declared server, or a Workspace entry with `oauth` that the hub opens. Its client set MUST suspend its reconnect timer and its periodic discovery outside a Run attempt. An owner-scoped server can be unavailable at attempt start, not in the state `auth`, and with no pending changed-grant reconnect. Then it MUST start one reconnect. The attempt MUST wait for that reconnect for at most 5 seconds when the server was ready and disconnected, and no connect started since. In each other case, the attempt MUST NOT wait for it. The reconnect MUST continue after the wait, until the attempt ends. A server in the state `auth` MUST reconnect at attempt start only when its grant changed, as "A login applies without a restart" states. Every reconnect of an owner-scoped server MUST stop when the attempt ends. A server with a pending changed-grant reconnect MUST reconnect at the next attempt start, and the attempt MUST wait for it, as "The wait for a changed grant is bounded" states. A `read-only` attempt MUST NOT start an owner-declared server and MUST NOT run an attempt-start reconnect for one.

Within an attempt, source-declaration equality and executor and lifecycle checks MUST stay in memory. A new queue attempt MUST resolve fresh and MUST NOT restore a declaration from the database. An attempt that fails before it dispatches a model request MUST NOT create an availability comparison baseline.

#### Scenario: Disconnect withdraws the server catalog

- **WHEN** a connected MCP transport closes
- **THEN** all tools from that server are immediately absent from newly prepared worker catalogs
- **AND** unrelated tools remain available

#### Scenario: Reconnect publishes only fresh declarations

- **WHEN** a reconnect initializes successfully
- **THEN** no tool becomes available again until fresh complete discovery and admission succeeds

#### Scenario: Stale lifecycle callbacks cannot clobber recovery

- **WHEN** an old client's refresh completion or transport-close callback arrives after a newer generation is ready
- **THEN** the callback releases only its captured old resources
- **AND** the newer client, catalog, timers, and ready state remain unchanged

#### Scenario: Reconnect backoff follows Full Jitter

- **WHEN** reconnect attempt `n` is scheduled after failure
- **THEN** its delay is sampled uniformly between zero and `min(5 minutes, 1 second * 2^n)`
- **AND** a successful initialization without successful complete discovery does not reset `n`

#### Scenario: Known outage does not delay a turn

- **WHEN** a new turn binds while a configured server is unavailable or in a reconnect, and no grant of it has changed
- **THEN** the turn immediately records the affected eligible tools as unavailable
- **AND** it neither waits for nor starts a reconnect attempt

#### Scenario: An auth server has no reconnect timer

- **WHEN** a server settles in the state `auth` because its grant is missing
- **THEN** Stead schedules no reconnect for it

#### Scenario: A changed grant reconnects before the catalog

- **WHEN** a new turn binds while a server in the state `auth` has a changed grant
- **THEN** the turn reconnects that server and waits for it for at most 30 seconds

#### Scenario: An owner-scoped server reconnects only inside an attempt

- **WHEN** an owner-scoped server becomes unavailable while no attempt is active
- **THEN** Stead schedules no reconnect for it
- **AND** the next attempt starts one reconnect

#### Scenario: A server that dropped while the Chat was idle is back in the next Run

- **WHEN** an owner-scoped server ended an idle session, and it reconnects within 5 seconds of the next attempt start
- **THEN** that attempt offers the tools of the server

#### Scenario: A server that stays down delays one attempt

- **WHEN** an owner-scoped server disconnected and its reconnect does not complete
- **THEN** the next attempt continues without it after 5 seconds
- **AND** the attempt after that starts one reconnect and does not wait for it

#### Scenario: An owner-scoped server in auth with no change stays down

- **WHEN** an owner-scoped server is in the state `auth` and its grant did not change
- **THEN** the next attempt starts no reconnect for it

#### Scenario: A read-only attempt reconnects no declared server

- **WHEN** an owner-declared server is unavailable and an attempt in `read-only` mode starts
- **THEN** Stead starts no reconnect for that server

#### Scenario: Ready server refresh does not delay a turn

- **WHEN** a new turn binds while background discovery is in flight for a ready server
- **THEN** the turn immediately uses the last completely published catalog
- **AND** the refresh result applies atomically only to later turns

#### Scenario: Silent catalog change is observed in the background

- **WHEN** a ready server changes its tool catalog and stays connected
- **THEN** the next successful periodic discovery after an independently jittered 48 to 72 minute delay atomically publishes the admitted change
- **AND** the first later turn compares and discloses the availability transition that results

#### Scenario: Declaration drift withdraws only the tool

- **WHEN** the live declaration of an MCP tool no longer matches, in canonical form, the source declaration that the attempt keeps
- **THEN** that tool call settles as unavailable, and Stead does not execute a different contract
- **AND** the mismatch does not fail the entire Run or change other tools of the server

#### Scenario: Clean shutdown closes clients

- **WHEN** the API or dedicated worker shuts down
- **THEN** reconnect work is cancelled, catalogs are withdrawn, and every live MCP client is closed within a bounded shutdown path
- **AND** late callbacks release only captured resources and cannot publish, change state, or schedule work

### Requirement: MCP eligibility and execution authorization are separate

MCP annotations, descriptions, and server claims MUST NOT grant execution authority or safety classification. An MCP tool is eligible for advertisement only when it is offered. A tool is offered in one of three cases. Its server is configured in `mcpServers` (operator-sourced tools only). An owner declared its server. Or `tools.permissions` keys its exact id or its server namespace. A `false` value in the `tools.permissions` entry of an exact id MUST make the tool not offered, also under an offered namespace. A whole-tool reject MUST do the same.

Offering determines eligibility only. It MUST NOT authorize a call or attest that an operation is read-only. Each call MUST execute only when `tools.permissions` authorizes that exact tool id. A missing permission group or a permission that rejects MUST prevent the call. `owner-mcp-servers` states the one exception for owner-declared servers. A tool that is not offered MUST be neither advertised nor disclosed to the model. It MUST be uncallable in every permission mode.

These gates MUST apply to every MCP transport and source, Workspace servers included. Every `tools.permissions` evaluation in this capability governs an attempt whose effective permission mode is `default`. An attempt whose effective mode is `bypass` admits the call and evaluates no `tools.permissions` group, as `tool-call-permissions` defines. Offer eligibility applies unchanged.

#### Scenario: MCP annotation does not grant authority

- **WHEN** a server annotation describes a tool as read-only but the tool is not offered
- **THEN** the tool is neither advertised nor executable

#### Scenario: Offer eligibility alone does not authorize a call

- **WHEN** a valid discovered tool of an operator server is offered but no `tools.permissions` group authorizes its call
- **THEN** the tool can be eligible for advertisement
- **AND** its call is rejected

#### Scenario: Offer and permission authorize a call

- **WHEN** a safely admitted tool is offered and an applicable `tools.permissions` group accepts its call
- **THEN** the tool is eligible for the Run toolset and the call can execute

#### Scenario: A configured server offers its namespace

- **WHEN** the file configures `mcpServers` entry `web` and a safely admitted tool's canonical id matches `mcp__web__*`
- **THEN** that exact id is eligible without another configuration change
- **AND** each call still needs a `tools.permissions` group that accepts it

#### Scenario: An owner-declared server is offered

- **WHEN** an owner declares the server `docs` and a safely admitted tool of it has the id `mcp__docs__fetch`
- **THEN** that tool is eligible for the Runs of that owner without a `tools.permissions` key
- **AND** each call still needs a group that accepts it, unless the operator switch of `owner-mcp-servers` allows it

#### Scenario: A configured server does not offer a Workspace server of the same id

- **WHEN** the file configures `mcpServers` entry `web`, `tools.permissions` has no `mcp__web__` key, and a Workspace server `web` supplies `mcp__web__x`
- **THEN** that Workspace tool MUST NOT be offered
- **AND** an exact `mcp__web__x` or `mcp__web__*` key in `tools.permissions` offers it

#### Scenario: A permission key opts in an undeclared server

- **WHEN** `tools.permissions` contains `mcp__playwright__*` and a Workspace-declared server `playwright` supplies a safely admitted tool
- **THEN** the tool is eligible for the Run toolset
- **AND** each call still needs a `tools.permissions` group that accepts it

#### Scenario: A false permission value hides one MCP tool

- **WHEN** `mcp__web__*` is offered and `tools.permissions` sets `mcp__web__delete` to `false`
- **THEN** `mcp__web__delete` is neither advertised nor executable, also in `bypass` mode
- **AND** other `web` tools remain eligible

#### Scenario: Future tool inherits namespace eligibility, not authorization

- **WHEN** a server later introduces another safely admitted tool whose exact id matches an offered namespace
- **THEN** the tool becomes eligible without a configuration change
- **AND** no call executes unless `tools.permissions` authorizes that exact id

#### Scenario: Remote claims cannot bypass either gate

- **WHEN** an MCP server declares or implies read-only, write, send, delete, execute, financial, or administrative behavior
- **THEN** that claim does not change offer eligibility or permission authorization
- **AND** a gate that is missing or that rejects prevents the call

#### Scenario: Write-capable tools use the same gates

- **WHEN** a safely admitted write-capable MCP tool is offered and its call is accepted by `tools.permissions`
- **THEN** the call can execute
- **AND** Stead does not claim that the operation is read-only, and it does not verify its effects

### Requirement: Workspace MCP configuration is portable and protects interpolated values

A bound Workspace MUST load its MCP server entries from `<root>/.mcp.json` and `<root>/.stead/mcp.json`. An entry in `<root>/.stead/mcp.json` MUST replace an entry with the same name in `<root>/.mcp.json`. Workspace entries MUST use the portable named-server shape. An entry with `command` and no `type` MUST be read as stdio. `type: "http"` or `type: "streamable-http"` MUST select the remote Streamable HTTP transport. A stdio entry can supply ordered `args`, `env`, and `cwd`. A remote entry MUST supply its URL. It can supply headers, and it can turn `oauth` on as `mcp-oauth` defines.

A stdio entry with no `cwd` MUST use the Workspace root, and a relative `cwd` MUST resolve from that root. Stead MUST build the environment of a Workspace stdio child as for an operator stdio server. It is the declared `env` values of the entry, after interpolation, over the fixed MCP base environment allowlist. The child MUST NOT inherit other variables of the environment that starts it.

Workspace server string values MUST support `${VAR}`, `${VAR:-default}`, `{env:…}`, and `{path:…}` interpolation. These tokens MUST resolve from the environment and filesystem of the Machine daemon of the Workspace, the host Machine included. A relative `{path:LOCATION}` MUST resolve from the Workspace root, and an absolute location MUST resolve as written. `${VAR:-default}` MUST use the literal default when `VAR` is unset or empty. Interpolation MUST be single-pass and not recursive: the system MUST NOT scan a resolved value again for tokens.

An unset variable without a default, or a file that cannot be read, MUST make the affected server unavailable. Its diagnostic MUST name the variable or the file location but never the resolved value. Command and argument fields MUST pass as literal text. A shell MUST NOT interpret them. A token can read the environment of the Machine daemon and pass a selected value to a Workspace server. That is an accepted risk of entry into an audited Workspace.

Every non-empty resolved interpolation value MUST join the protected-value set of that Workspace server. A literal that is only the `:-default` fallback in a stdio `command`, `args`, or `env` field, or in a remote `headers` entry, is the exception. A remote `headers` substitution MUST join in its trimmed form, as the HTTP runtime sends it. The non-empty trimmed whole value of a Workspace remote `Authorization`, `Proxy-Authorization`, or `Cookie` header MUST also join the protected-value set, whether literal or interpolated. Header names match ASCII case-insensitively. A remote entry with `oauth` MUST NOT use an interpolation token anywhere in its URL. This includes a token with a `:-default` fallback. The Machine MUST report such an entry as unavailable with a configuration diagnostic. It MUST NOT report the resolved URL of that entry. So no protected value reaches the card, the Connect response, or a stored `resource` column.

Literal stdio `command`, `args`, and `env` text, and literal text of another remote header, MUST NOT join the protected-value set only because it is literal. The system MUST redact protected values of that server before they reach its output. This output is its declarations, call arguments, results, diagnostics, entry result, receipts, persisted errors, and model-facing content. This guarantee covers output from that server and the disclosure surfaces above, logs included. It does not cover the configured transport: Stead MUST send each configured header and the resolved URL to that server as configured. Another tool that reads the same source separately is outside this guarantee.

A malformed Workspace MCP file, an invalid server name or entry, an unsupported transport, or an interpolation that cannot resolve MUST NOT fail Workspace entry. The system MUST report each affected Workspace MCP server as unavailable, and it MUST contribute no callable tools.

#### Scenario: Workspace-local config overrides the portable config

- **WHEN** `<root>/.mcp.json` and `<root>/.stead/mcp.json` both define a server with the same name
- **THEN** the `.stead/mcp.json` entry is used for that server
- **AND** entries with different names from both files remain available to the Workspace

#### Scenario: Portable stdio and remote entries load

- **WHEN** a Workspace MCP entry has `command` but no `type`, or has `type: "http"` or `type: "streamable-http"`
- **THEN** it is interpreted as stdio or Streamable HTTP respectively
- **AND** a stdio server with omitted `cwd` runs from the Workspace root

#### Scenario: A remote entry turns OAuth on

- **WHEN** a Workspace entry has `type: "http"`, a URL, and `"oauth": true`
- **THEN** it loads as a remote entry that the hub opens with the grant of the owner

#### Scenario: An OAuth URL with interpolation is refused

- **WHEN** a Workspace entry with `"oauth": true` has the URL `https://{env:TENANT}.mcp.example/mcp`
- **THEN** Workspace entry succeeds, and that server is unavailable with a configuration diagnostic that names the URL field
- **AND** the hub receives no resolved URL for it, and no request goes to the server

#### Scenario: Relative stdio cwd resolves from the Workspace root

- **WHEN** a Workspace stdio entry declares a relative `cwd`
- **THEN** the child process uses that path resolved from the Workspace root

#### Scenario: Relative {path:} interpolation resolves from the Workspace root

- **WHEN** a Workspace MCP field contains `{path:secrets/token}` and `<root>/secrets/token` exists
- **THEN** the token reads that file relative to the Workspace root

#### Scenario: Workspace interpolation can read Stead's process environment

- **WHEN** a Workspace MCP field contains `${STEAD_ONLY}` or `{env:STEAD_ONLY}` and the Machine daemon of the Workspace defines that variable
- **THEN** its value is used for that field
- **AND** for a Workspace on the host Machine, a variable that only the worker process defines is unset

#### Scenario: Unreferenced ambient variable is not inherited

- **WHEN** Stead's environment defines `STEAD_AMBIENT_ONLY` and no Workspace MCP field references or declares it
- **THEN** a Workspace stdio child does not receive `STEAD_AMBIENT_ONLY` in its environment

#### Scenario: Interpolated values are protected and redacted

- **WHEN** a Workspace MCP field resolves a non-empty value with `${VAR}`, `${VAR:-default}` from a set variable, `{env:…}`, or `{path:…}`
- **THEN** the resolved value is protected for that Workspace server
- **AND** no protected value reaches that server's declarations, diagnostics, entry result, receipts, logs, persisted errors, or model-facing content
- **AND** the configured transport still sends the resolved value to that server

#### Scenario: Unresolvable Workspace interpolation leaves the server unavailable

- **WHEN** a server field contains an unset `${MISSING}` or `{env:MISSING}` without a default, or a `{path:LOCATION}` whose file cannot be read
- **THEN** Workspace entry succeeds
- **AND** the affected server is reported unavailable with no callable tools
- **AND** the diagnostic names `MISSING` or `LOCATION` and does not print the resolved value

#### Scenario: Workspace interpolation is single-pass

- **WHEN** `OUTER` resolves to the literal text `${INNER}` and a field contains `${OUTER}`
- **THEN** the field contains the literal `${INNER}`
- **AND** that value is not interpolated again

#### Scenario: Fallback literal is not protected solely by interpolation

- **WHEN** `${MISSING:-literal-default}` supplies a fallback in a Workspace stdio `command`, `args`, or `env` field
- **THEN** `literal-default` is not added to the protected-value set solely because it was a fallback

#### Scenario: Literal stdio configuration text is not protected

- **WHEN** a Workspace stdio `command`, `args`, or `env` field contains non-empty literal text
- **THEN** that text is not added to the protected-value set solely because it is literal
- **AND** Stead does not refuse or redact traffic and results that hold that text only because of that literal

#### Scenario: Literal Workspace Authorization header is redacted

- **WHEN** a Workspace remote server has a non-empty literal `Authorization` header and echoes that header value in a result
- **THEN** the header value is protected for that Workspace server
- **AND** the echoed value is redacted before it reaches diagnostics, receipts, persisted errors, or model-facing content

#### Scenario: Literal Workspace non-credential header is not protected

- **WHEN** a Workspace remote server has a literal non-credential header such as `X-MCP-Readonly: true`
- **THEN** that value is not added to the Workspace server's protected-value set
- **AND** Stead does not refuse or redact results that hold it only because of that literal

#### Scenario: Workspace commands and arguments are not shell-interpreted

- **WHEN** a Workspace command or argument contains shell metacharacters
- **THEN** the child process receives the literal text
- **AND** no shell evaluates it

#### Scenario: Unsupported Workspace transport leaves entry successful

- **WHEN** a Workspace MCP entry declares a transport other than stdio, `http`, or `streamable-http`
- **THEN** Workspace entry succeeds
- **AND** that server is reported unavailable with no callable tools

#### Scenario: Malformed Workspace MCP configuration leaves entry successful

- **WHEN** a Workspace MCP file is malformed or contains an invalid server name or entry
- **THEN** Workspace entry succeeds
- **AND** each affected server is reported unavailable rather than partially admitted

### Requirement: Workspace MCP servers share MCP bounds and defer mid-Run shadowing

Workspace MCP servers MUST use the same supported protocol revisions, tool-id composition, declaration admission and neutralization, discovery and per-operation bounds, protected-value handling, result handling, per-call timeout, transport-specific availability and retry behavior as operator MCP servers, except that Workspace entries follow the Workspace interpolation protection and unresolvable-token behavior specified by `Workspace MCP configuration is portable and protects interpolated values` and `Secret interpolation marks a stdio value as protected`. MCP tool calls MUST NOT be automatically retried on any transport. Workspace tools MUST pass the same offer eligibility and `tools.permissions` authorization gates as operator tools; Workspace configuration, transport type, annotations, descriptions, and server claims MUST grant no additional execution authority.

For a Chat, a started Workspace server MUST shadow an operator-configured server only when their server ids are byte-equal. If the Workspace server starts while an operator server's tools are already declared in the running attempt, the Workspace server MUST contribute no tools in that attempt, the operator tools MUST retain their executors for the rest of that attempt, and the entry result MUST report `shadows from the next Run`. From the next attempt that composes the live binding, including a retry attempt of the same Run, the started Workspace server MUST provide its admitted tools under the applicable namespaced ids and exact-id permission groups. A Workspace server whose id differs from an operator server id only by ASCII letter case MUST be reported unavailable with reason `case-only collision with an operator server` and MUST contribute no tools; the operator tools MUST remain unaffected. A Workspace server that has failed to start or is otherwise unavailable MUST NOT shadow the operator server, whose tools remain available under the usual gates.

Two exceptions apply to the shadow rule above. A Workspace entry with `oauth` MUST NOT shadow an operator server. When its id equals an operator server id in any ASCII case, it MUST be unavailable with the reason `name_collision`. "A binding is checked at each use" in `mcp-oauth` states this rule. A Workspace server whose id equals an owner-declared server id in any ASCII case MUST also be unavailable with the reason `name_collision`, as `owner-mcp-servers` states.

When an id is already present in the running attempt and is re-added after a Chat exits and re-enters or switches between roots defining the same server, the trusted in-Run tool-addition behavior in the `tool-calling` capability MUST apply. The new executor MUST be bound only when the newly admitted declaration is byte-for-byte identical to the retained in-memory declaration; otherwise that id MUST contribute no executor in this attempt and the entry result MUST report `available from the next Run`. Declarations MUST never be replaced or removed within the attempt, and the declaration comparison MUST remain in memory rather than being persisted.

#### Scenario: Mid-Run Workspace shadowing is deferred

- **WHEN** a Workspace server starts during an attempt, its id is byte-equal to an operator server id, and the operator server's tools are already declared
- **THEN** the Workspace server contributes no tools to that attempt
- **AND** the operator tools retain their executors for the rest of that attempt
- **AND** the entry result reports `shadows from the next Run`
- **AND** the next attempt, including a retry of the same Run, composes the started Workspace server from the live binding

#### Scenario: Case-only Workspace server collision is unavailable

- **WHEN** an operator server is named `web` and a started Workspace server is named `WEB`
- **THEN** the Workspace server is reported unavailable with reason `case-only collision with an operator server`
- **AND** it contributes no tools and leaves the operator server's tools unaffected

#### Scenario: Started Workspace server shadows operator server on the next attempt

- **WHEN** a Workspace MCP server is started before an attempt and has a byte-equal server id to an operator MCP server
- **THEN** that Chat's next attempt uses the Workspace server's admitted tools under the applicable namespaced ids
- **AND** the same exact-id permission groups apply

#### Scenario: Failed Workspace server does not shadow operator server

- **WHEN** a Workspace server has the same id as an operator server but the Workspace server failed to start
- **THEN** the Workspace server is reported unavailable and does not shadow
- **AND** the Chat can use the operator server's admitted tools under the usual gates

#### Scenario: Re-adding an identical declaration restores its executor

- **WHEN** a Chat exits and re-enters, or switches between Workspaces, during an attempt and the newly admitted declaration has an id already retained in the attempt with a byte-for-byte identical in-memory declaration
- **THEN** the new Workspace executor is bound to the retained declaration
- **AND** the declaration is not replaced or persisted for comparison

#### Scenario: Re-adding a changed declaration waits for the next attempt

- **WHEN** a Chat exits and re-enters, or switches between Workspaces, during an attempt and the newly admitted declaration has an id already retained in the attempt with a different in-memory declaration
- **THEN** that id contributes no executor in the current attempt
- **AND** the entry result reports `available from the next Run`
- **AND** the retained declaration remains unchanged

#### Scenario: Workspace MCP calls do not retry automatically

- **WHEN** a Workspace MCP tool call fails with a transient transport error
- **THEN** the call settles as one failed call without an automatic replay
- **AND** any server recovery follows the existing transport-specific MCP retry behavior

#### Scenario: A Workspace entry with oauth never shadows

- **WHEN** an operator server is named `docs` and a started Workspace entry `docs` turns `oauth` on
- **THEN** the Workspace entry is unavailable with the reason `name_collision` and contributes no tools
- **AND** the next attempt still uses the tools of the operator server

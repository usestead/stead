# Spec Delta

## ADDED Requirements

### Requirement: An OAuth server without a usable grant is unavailable as auth

A server with `oauth` on and no usable grant MUST be unavailable with the reason `auth`. Stead MUST withdraw its tools. Stead MUST NOT schedule a reconnect for it, and Stead MUST NOT send it an automatic request until its grant changes. An explicit login, and `mcp:status` for an operator entry, can still read the protected resource metadata and the authorization server metadata of that server.

#### Scenario: A server with no login is withdrawn

- **WHEN** a Run starts and the grant of an OAuth server does not exist
- **THEN** the server is unavailable with the reason `auth` and offers no tool
- **AND** the other MCP servers of the Run stay available

#### Scenario: No reconnect timer runs

- **WHEN** a server is unavailable with the reason `auth`
- **THEN** Stead sends no automatic request to that server until its grant changes

#### Scenario: An explicit login reads the metadata

- **WHEN** an owner selects Connect for a Workspace server that is unavailable with the reason `auth` and has no grant
- **THEN** Stead reads the protected resource metadata and the authorization server metadata of that server
- **AND** Stead starts no reconnect of that server until its grant changes

### Requirement: A login applies without a restart

At each attempt start, Stead MUST find each server in the state `auth` whose grant changed, as `mcp-oauth` defines. Stead MUST reconnect each such server, with fresh discovery, before it builds the tool catalog. Stead MUST reconnect these servers at the same time. This rule MUST apply to the shared runtime and to each Workspace and owner client set. A `read-only` attempt MUST NOT reconnect an owner-declared server, and it MUST NOT consume its change.

#### Scenario: A Workspace server connects after a login

- **WHEN** an owner logs in to a Workspace server that was unavailable with the reason `auth`, and a new attempt starts
- **THEN** the attempt connects the server before it composes its tools

#### Scenario: An operator server connects after a login

- **WHEN** the operator logs in to a server of the shared runtime that was unavailable with the reason `auth`, and a new attempt starts
- **THEN** the attempt connects the server before it builds the tool catalog

### Requirement: The wait for a changed grant is bounded

An attempt MUST wait for the reconnect of a changed grant for at most 30 seconds, the connect deadline of an MCP client. After that time, the server MUST stay unavailable for that attempt. When the reconnect starts, the server MUST leave the state `auth`. On the shared runtime the reconnect MUST continue, its result MUST apply to a later attempt, and a later attempt MUST NOT wait again for that change. In a client set that uses an owner grant, the reconnect MUST stop when the attempt ends. That stop MUST NOT consume the change: the server MUST keep a pending changed-grant reconnect until one reconnect connects or fails. At each later attempt start, Stead MUST reconnect a server with a pending changed-grant reconnect, and the attempt MUST wait for it for at most the same 30 seconds. A `read-only` attempt MUST NOT reconnect an owner-declared server, and the change stays pending. The wait comes before the tool catalog, so short attempts cannot stop every reconnect before it can finish. An owner grant MUST still be used only inside an attempt. A reconnect that fails for a reason other than `auth` MUST follow the usual reconnect rules of its client set.

#### Scenario: A slow reconnect does not hold the attempt

- **WHEN** the reconnect of a changed grant on the shared runtime takes longer than 30 seconds
- **THEN** the attempt continues with that server unavailable
- **AND** a later attempt uses the server after the reconnect completes

#### Scenario: An owner-grant reconnect stops with its attempt

- **WHEN** the reconnect of a changed owner grant takes longer than 30 seconds and the attempt ends before the reconnect connects or fails
- **THEN** the reconnect stops
- **AND** the next attempt start reconnects the server and waits for it for at most 30 seconds

#### Scenario: Short attempts do not prevent an owner-grant reconnect

- **WHEN** several attempts in a row end before the reconnect of a changed owner grant connects or fails
- **THEN** each next attempt start reconnects the server and waits for it for at most 30 seconds before it builds the tool catalog
- **AND** no request with the owner grant is sent while no attempt is active

#### Scenario: A failed reconnect does not wait again

- **WHEN** the reconnect of a changed grant fails before its attempt ends and the grant does not change again
- **THEN** the next attempt does not wait for that server
- **AND** a failure other than `auth` follows the usual reconnect rules of its client set

### Requirement: The hub opens a Workspace entry that turns OAuth on

For a remote Workspace entry with `oauth`, the Machine MUST resolve the declaration and report its URL and the protected parts of it. The hub MUST open the connection. A URL that the hub cannot reach MUST make the server unavailable.

#### Scenario: The hub connects with the grant

- **WHEN** a Workspace on a Machine declares a remote entry with `oauth` and the owner has a usable grant
- **THEN** the hub connects to the resolved URL
- **AND** the Machine receives no `mcp.open` request for that entry

#### Scenario: Another entry still runs on the Machine

- **WHEN** the same Workspace declares a second remote entry without `oauth`
- **THEN** the Machine opens that entry as before

### Requirement: The entry result offers a login for a server in the state auth

A Workspace entry result MUST report each server in the state `auth` with that reason. The result MUST say how the owner connects it. The model MUST NOT receive an authorization URL. An authenticated owner request MUST create the URL.

#### Scenario: The entry result names the reason auth

- **WHEN** an owner enters a Workspace whose OAuth server has no grant
- **THEN** the entry result reports the server as `unavailable` with the reason `auth`

#### Scenario: The owner connects from the result

- **WHEN** the owner selects Connect for that server
- **THEN** the response holds an authorization URL for that owner only

## MODIFIED Requirements

### Requirement: Disconnect withdraws tools and reconnect requires fresh discovery

When an MCP client disconnects, Stead MUST atomically withdraw every tool from that server before it schedules a reconnect. Reconnect attempts MUST run in the background and stay single-flight. They MUST reset the attempt counter only after initialization and complete discovery and admission succeed.

For a remote transport, reconnect MUST use AWS Full Jitter. For zero-based failure attempt `n`, Stead MUST sample uniformly from zero through `min(5 minutes, 1 second * 2^n)`. Attempts MUST continue indefinitely while the server stays configured. The exceptions are a server in the state `auth`, which has no reconnect timer, and a server that uses an owner grant. For a local stdio transport, attempts MUST be bounded as "stdio launch failures retry a bounded number of times" specifies. An unbounded loop there starts a new child process each time. It does not open a socket again. The most common cause is a configuration error that no retry resolves.

A worker attempt that sees the server unavailable or in a reconnect MUST use that runtime state at once. It MUST NOT wait for a reconnect, and it MUST NOT start one. There are two exceptions. A server in the state `auth` whose grant changed follows "A login applies without a restart". A client set that uses an owner grant follows its own attempt-start rule below. Reconnection MUST create a fresh client and session. It MUST publish no tool until complete fresh discovery and admission succeed. A timer or cached declaration MUST NOT re-advertise a stale tool.

Every per-server asynchronous operation and callback MUST be fenced by the current lifecycle generation and the exact client identity. A callback from an older client or generation MUST NOT publish or withdraw the current catalog. It MUST NOT close the current client, change current lifecycle state, or schedule reconnect or state work. It can release only resources that it captured from its own stale generation. Runtime shutdown is terminal. It MUST invalidate every current generation and client identity before cancellation and close begin. After shutdown starts, no callback can publish or withdraw a catalog or change lifecycle state. No callback can schedule reconnect or refresh work, even if it captured the formerly current generation.

While ready, each instance-managed server MUST undergo complete discovery periodically in the background. The base interval is one hour with an independent jitter of ±20% for each server, process, and cycle. This gives a delay of 48 to 72 minutes. A stdio server that has settled as unavailable MUST also be scheduled on that same periodic occasion, with the same interval and jitter. Its tick attempts recovery, which is a fresh child process and complete discovery. It does not refresh a catalog that the server no longer has. This interval MUST NOT be operator-configurable in this capability.

A new turn MUST perform no MCP network I/O. The one exception is the bounded reconnect of a server whose grant changed, as "A login applies without a restart" states. It MUST bind the latest atomically published catalog at once, even if a refresh is in flight. A successful refresh MUST publish only after complete pagination and admission. Declaration additions, removals, and drift become visible to the next turn after that atomic publication. A discovery failure MUST withdraw the affected server at once. It MUST NOT retain a catalog that is known to have failed.

A client set that uses an owner grant MUST suspend its reconnect timer and its periodic discovery outside a Run attempt. At attempt start, an unavailable server of such a set that is not in the state `auth` and has no pending changed-grant reconnect MUST start one reconnect, and the attempt MUST NOT wait for it. A server in the state `auth` MUST reconnect at attempt start only when its grant changed, as "A login applies without a restart" states. Every reconnect of such a set MUST stop when the attempt ends. A server with a pending changed-grant reconnect MUST reconnect at the next attempt start, and the attempt MUST wait for it, as "The wait for a changed grant is bounded" states. A `read-only` attempt MUST NOT start an owner-declared server and MUST NOT run an attempt-start reconnect for one.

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

#### Scenario: An owner-grant server reconnects only inside an attempt

- **WHEN** a server that uses an owner grant becomes unavailable while no attempt is active
- **THEN** Stead schedules no reconnect for it
- **AND** the next attempt starts one reconnect and does not wait for it

#### Scenario: An owner-grant server in auth with no change stays down

- **WHEN** a server that uses an owner grant is in the state `auth` and its grant did not change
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

### Requirement: MCP calls use bounded non-retrying execution and portable results

Each MCP tool call MUST use the per-call Run cancellation signal and the effective tool-call timeout, on every transport. Stead MUST NOT retry an MCP tool call on any transport. A successful MCP response MUST map in one fixed way into the structured tool-result contract. It MUST go through the truncation, persistence, live-stream, and later-turn replay paths. An MCP error, timeout, disconnect, or missing result MUST become a structured non-fatal tool observation. Raw remote exception text MUST NOT become the recorded result.

For a remote transport, the 1 MiB pre-parse cap MUST apply at the adapter `fetch` boundary. It MUST apply to a call response body, a non-2xx error body, and an SSE event. A value above that cap MUST stop consumption and count as malformed transport or JSON-RPC input. For a local stdio transport, the same 1 MiB cap of "Discovery is complete, bounded, and isolated" MUST apply to a call response line. A line above that cap MUST stop consumption and count as malformed transport or JSON-RPC input, and Stead MUST stop the child process. A malformed stdio message within the cap MUST also count as malformed transport or JSON-RPC input.

During a tool call over a remote transport, some failures MUST also atomically withdraw the catalog of that process for the server. They MUST also start its background reconnect path. These failures are a network disconnect, HTTP `401` or `403`, HTTP `404` with an MCP session, and a malformed transport or JSON-RPC response. A `403` with `insufficient_scope` from a server with `oauth` on is the exception. Each other failure MUST settle only the call. These failures are HTTP `429`, any `5xx`, and each other valid `4xx`, `410` included. They also include a valid tool-level MCP error, `CallToolResult.isError`, invalid tool output, a per-call timeout, a Run cancellation, and a caller cancellation. They MUST NOT change server availability.

A `403` with `insufficient_scope` from a server with `oauth` on MUST atomically withdraw the catalog of that process for the server. The server MUST then be unavailable with the reason `auth`, with no reconnect timer.

A local stdio transport has no HTTP status and no session, so the matrix MUST apply as follows. A child-process exit and a malformed transport or JSON-RPC response MUST atomically withdraw the catalog of that process for the server. They MUST also start its bounded retry path. A valid tool-level MCP error, `CallToolResult.isError`, invalid tool output, a per-call timeout, a Run cancellation, and a caller cancellation MUST settle only the call. They MUST NOT change server availability.

An HTTP failure during initialization, discovery, or background refresh MUST make the server unavailable. It MUST also start the reconnect path, because that operation cannot publish or keep a complete catalog. For a server with `oauth` on, lost access and a `403` with `insufficient_scope` are the exceptions. They make the server unavailable with the reason `auth`, with no reconnect timer, as `mcp-oauth` states. HTTP `410` MUST NOT create a terminal state or a state that needs a manual reset. It follows the usual rules of its stage. Lifecycle classification MUST use the trusted operation stage, the transport status, the session presence, and the protocol structure. It MUST NOT use remote error text.

#### Scenario: Successful remote search is replayable

- **WHEN** an offered MCP search tool returns a successful result
- **THEN** the result is mapped into the normal structured tool result, shown live, persisted, and replayed on a later turn

#### Scenario: Call timeout is non-fatal

- **WHEN** an MCP call exceeds its effective timeout
- **THEN** it settles as a structured timeout observation and the Run continues
- **AND** the server remains ready

#### Scenario: Tool-level error remains call-local

- **WHEN** a valid MCP response reports a tool-level error, `isError`, or invalid tool output
- **THEN** the affected call settles as a structured error observation
- **AND** the server stays ready, and Stead does not withdraw other tools of the server

#### Scenario: Transport integrity failure withdraws the server

- **WHEN** a call encounters a network disconnect, invalid or expired session, or malformed transport/JSON-RPC response
- **THEN** the affected call settles as a structured non-fatal error observation
- **AND** that process atomically withdraws the server catalog and starts background reconnect

#### Scenario: Oversized tool-call response is bounded before parsing

- **WHEN** a tool-call response body or SSE event exceeds 1 MiB
- **THEN** Stead stops consumption before it parses JSON or JSON-RPC, and it records a structured non-fatal error observation
- **AND** that process withdraws the server catalog and starts background reconnect as for malformed transport input

#### Scenario: A scope challenge withdraws the server as auth

- **WHEN** a tool call returns `403` with `insufficient_scope` from a server with `oauth` on
- **THEN** the call settles as a structured non-fatal error observation
- **AND** the server is unavailable with the reason `auth` and no reconnect timer runs

#### Scenario: Call-level HTTP rejection follows the status matrix

- **WHEN** a tool call returns `429`, `5xx`, or another valid `4xx` other than `401`, `403`, or a session-bearing `404`
- **THEN** the affected call settles as a structured non-fatal remote rejection
- **AND** the server remains ready

#### Scenario: HTTP 410 is not terminal

- **WHEN** a tool call returns HTTP `410`
- **THEN** it follows the ordinary call-local `4xx` behavior
- **AND** no permanent-disabled state is created

#### Scenario: Control-plane HTTP failure withdraws the server

- **WHEN** initialization, discovery, or background refresh receives an HTTP failure that is not lost access or an `insufficient_scope` challenge of a server with `oauth` on
- **THEN** the affected server becomes unavailable and enters background reconnect
- **AND** response-body prose does not alter that classification

#### Scenario: Cancellation does not diagnose server health

- **WHEN** a Run or caller cancellation aborts an MCP call
- **THEN** the call settles under existing cancellation precedence
- **AND** the server's ready state is unchanged

#### Scenario: Call is not automatically retried

- **WHEN** an MCP call fails with a transient transport error
- **THEN** Stead records one failed call and does not issue the same call again automatically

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

Every non-empty resolved interpolation value MUST join the protected-value set of that Workspace server. A literal that is only the `:-default` fallback in a stdio `command`, `args`, or `env` field, or in a remote `headers` entry, is the exception. A remote `headers` substitution MUST join in its trimmed form, as the HTTP runtime sends it. The non-empty trimmed whole value of a Workspace remote `Authorization`, `Proxy-Authorization`, or `Cookie` header MUST also join the protected-value set, whether literal or interpolated. Header names match ASCII case-insensitively. Each resolved part of the URL of an entry with `oauth` MUST also join the protected-value set.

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
- **THEN** it loads as a remote entry that uses an owner grant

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

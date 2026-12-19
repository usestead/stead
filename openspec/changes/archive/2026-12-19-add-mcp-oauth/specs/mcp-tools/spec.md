# Spec Delta

## ADDED Requirements

### Requirement: An OAuth server without a usable grant is unavailable as auth

A server with `oauth` on and no usable grant MUST be unavailable with the reason `auth`. Stead MUST withdraw its tools. Stead MUST NOT schedule a reconnect for it. Apart from the discovery that "A server without a grant discovers once" allows, Stead MUST NOT send it an automatic request until its grant changes. An explicit login, and `mcp:status` for an operator entry, can still read the protected resource metadata and the authorization server metadata of that server.

#### Scenario: A server with no login is withdrawn

- **WHEN** a Run starts and the grant of an OAuth server does not exist
- **THEN** the server is unavailable with the reason `auth` and offers no tool
- **AND** the other MCP servers of the Run stay available

#### Scenario: No reconnect timer runs

- **WHEN** a server is unavailable with the reason `auth`
- **THEN** Stead sends no automatic request to that server until its grant changes

### Requirement: A server without a grant discovers once

Each connect of a server with `oauth` on can first run one discovery, as `mcp-oauth` defines it. An entry that names `authorizationServer` skips the protected resource metadata and reads the metadata of that issuer. The OAuth request deadline MUST bound that discovery. The discovery records the resource and the issuer that "A grant change is found from the record" in `mcp-oauth` needs.

#### Scenario: A server without a grant discovers once

- **WHEN** a server with `oauth` on connects and no grant exists for it
- **THEN** Stead runs that discovery once and records the resource and the issuer
- **AND** the server is unavailable with the reason `auth` and gets no further automatic request until its grant changes

### Requirement: A login applies without a restart

At each attempt start, Stead MUST find each server in the state `auth` whose grant changed, as `mcp-oauth` defines. Stead MUST reconnect each such server, with fresh discovery, before it builds the tool catalog. Stead MUST reconnect these servers at the same time. This rule MUST apply to the shared runtime.

#### Scenario: An operator server connects after a login

- **WHEN** the operator logs in to a server of the shared runtime that was unavailable with the reason `auth`, and a new attempt starts
- **THEN** the attempt connects the server before it builds the tool catalog

### Requirement: The wait for a changed grant is bounded

An attempt MUST wait for the reconnect of a changed grant for at most 30 seconds, the connect deadline of an MCP client. After that time, the server MUST stay unavailable for that attempt. When the reconnect starts, it MUST consume the change. "Overlapping attempts share the wait" states how later attempts wait. On the shared runtime the reconnect MUST continue, its result MUST apply to a later attempt, and a later attempt MUST NOT wait again for that change. A reconnect that fails for a reason other than `auth` MUST follow the usual reconnect rules of its client set.

#### Scenario: A slow reconnect does not hold the attempt

- **WHEN** the reconnect of a changed grant on the shared runtime takes longer than 30 seconds
- **THEN** the attempt continues with that server unavailable
- **AND** a later attempt uses the server after the reconnect completes

### Requirement: Overlapping attempts share the wait

A later attempt MUST NOT start another reconnect for a change that a reconnect consumed. An attempt that starts while that reconnect runs MUST wait for it. That wait MUST end when the 30 seconds of the first attempt end. An attempt that starts after that time MUST NOT wait.

#### Scenario: Overlapping attempts share the wait

- **WHEN** an attempt starts a reconnect for a changed grant and a second attempt starts 10 seconds later while the reconnect runs
- **THEN** the second attempt waits for the same reconnect for at most the remaining 20 seconds
- **AND** an attempt that starts after the 30 seconds of the first attempt does not wait

#### Scenario: A failed reconnect does not wait again

- **WHEN** the reconnect of a changed grant fails before its attempt ends and the grant does not change again
- **THEN** the next attempt does not wait for that server
- **AND** a failure other than `auth` follows the usual reconnect rules of its client set

## MODIFIED Requirements

### Requirement: Disconnect withdraws tools and reconnect requires fresh discovery

When an MCP client disconnects, Stead MUST atomically withdraw every tool from that server before it schedules a reconnect. Reconnect attempts MUST run in the background and stay single-flight. They MUST reset the attempt counter only after initialization and complete discovery and admission succeed.

For a remote transport, reconnect MUST use AWS Full Jitter. For zero-based failure attempt `n`, Stead MUST sample uniformly from zero through `min(5 minutes, 1 second * 2^n)`. Attempts MUST continue indefinitely while the server stays configured. The exception is a server in the state `auth`, which has no reconnect timer. For a local stdio transport, attempts MUST be bounded as "stdio launch failures retry a bounded number of times" specifies. An unbounded loop there starts a new child process each time. It does not open a socket again. The most common cause is a configuration error that no retry resolves.

A worker attempt that sees the server unavailable or in a reconnect MUST use that runtime state at once. It MUST NOT wait for a reconnect, and it MUST NOT start one. The exceptions are a server in the state `auth` whose grant changed, and a server in the reconnect that such a change started. Both follow "A login applies without a restart" and "Overlapping attempts share the wait". Reconnection MUST create a fresh client and session. It MUST publish no tool until complete fresh discovery and admission succeed. A timer or cached declaration MUST NOT re-advertise a stale tool.

Every per-server asynchronous operation and callback MUST be fenced by the current lifecycle generation and the exact client identity. A callback from an older client or generation MUST NOT publish or withdraw the current catalog. It MUST NOT close the current client, change current lifecycle state, or schedule reconnect or state work. It can release only resources that it captured from its own stale generation. Runtime shutdown is terminal. It MUST invalidate every current generation and client identity before cancellation and close begin. After shutdown starts, no callback can publish or withdraw a catalog or change lifecycle state. No callback can schedule reconnect or refresh work, even if it captured the formerly current generation.

While ready, each instance-managed server MUST undergo complete discovery periodically in the background. The base interval is one hour with an independent jitter of ±20% for each server, process, and cycle. This gives a delay of 48 to 72 minutes. A stdio server that has settled as unavailable MUST also be scheduled on that same periodic occasion, with the same interval and jitter. Its tick attempts recovery, which is a fresh child process and complete discovery. It does not refresh a catalog that the server no longer has. This interval MUST NOT be operator-configurable in this capability.

A new turn MUST perform no MCP network I/O. The one exception is the bounded reconnect of a server whose grant changed, as "A login applies without a restart" states. It MUST bind the latest atomically published catalog at once, even if a refresh is in flight. A successful refresh MUST publish only after complete pagination and admission. Declaration additions, removals, and drift become visible to the next turn after that atomic publication. A discovery failure MUST withdraw the affected server at once. It MUST NOT retain a catalog that is known to have failed.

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

A `403` with `insufficient_scope` from a server with `oauth` on MUST atomically withdraw the catalog of that process for the server. The server MUST then be unavailable with the reason `auth`, with no reconnect timer. The exception is a challenge whose scope Stead cannot record because a refresh is in progress or the grant changed, as "A 403 insufficient_scope asks for a new login" in `mcp-oauth` states. That challenge does not give the reason `auth`; it withdraws the catalog and starts the reconnect path as another `403` does.

A local stdio transport has no HTTP status and no session, so the matrix MUST apply as follows. A child-process exit and a malformed transport or JSON-RPC response MUST atomically withdraw the catalog of that process for the server. They MUST also start its bounded retry path. A valid tool-level MCP error, `CallToolResult.isError`, invalid tool output, a per-call timeout, a Run cancellation, and a caller cancellation MUST settle only the call. They MUST NOT change server availability.

An HTTP failure during initialization, discovery, or background refresh MUST make the server unavailable. It MUST also start the reconnect path, because that operation cannot publish or keep a complete catalog. For a server with `oauth` on, lost access and a `403` with `insufficient_scope` are the exceptions. They make the server unavailable with the reason `auth`, with no reconnect timer, as `mcp-oauth` states. A `403` with `insufficient_scope` whose scope Stead cannot record because a refresh is in progress or the grant changed does not give the reason `auth`; it starts the reconnect path. HTTP `410` MUST NOT create a terminal state or a state that needs a manual reset. It follows the usual rules of its stage. Lifecycle classification MUST use the trusted operation stage, the transport status, the session presence, and the protocol structure. It MUST NOT use remote error text.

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

- **WHEN** a tool call returns `403` with `insufficient_scope` from a server with `oauth` on, and Stead records the scope of the challenge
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

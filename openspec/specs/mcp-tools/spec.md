# mcp-tools

## Purpose

Defines how operator-configured MCP servers — remote Streamable HTTP endpoints and local stdio child processes — contribute offered tools authorized by operator permissions to Stead without making unrelated chats depend on a server's health or exposing its credentials.

## Requirements

### Requirement: Operators can configure remote Streamable HTTP MCP servers

The instance configuration SHALL accept zero or more named remote MCP servers. Each server SHALL use one absolute `http` or `https` URL and MAY carry static request headers whose values use the instance configuration's existing interpolation rules. Streamable HTTP SHALL be the only supported remote MCP transport; local servers are covered by a separate requirement. Each configured server SHALL have an independent client lifecycle; failure of one server MUST NOT prevent startup, native-tool use, answer-only Runs, or another MCP server from operating.

This capability SHALL offer MCP protocol `2025-11-25` and MAY negotiate only the session-capable revisions `2025-03-26`, `2025-06-18`, and `2025-11-25` supported by the pinned client. This revision set SHALL apply to every supported transport. It SHALL NOT attempt the breaking sessionless `2026-07-28` wire shape and SHALL NOT fall back to the deprecated HTTP+SSE transport from `2024-11-05`. Support for modern-first protocol negotiation is a separate capability change.

#### Scenario: Configured server connects

- **WHEN** an operator configures a reachable Streamable HTTP MCP endpoint
- **THEN** the instance initializes an independent MCP client for that server and discovers its tools

#### Scenario: Offline server does not block the instance

- **WHEN** one configured MCP endpoint is offline during startup
- **THEN** the instance still starts and serves answer-only and unrelated native-tool Runs
- **AND** tools from the offline server remain unavailable

#### Scenario: Unsupported transport is rejected

- **WHEN** configuration attempts to declare legacy SSE or another transport that is neither Streamable HTTP nor stdio
- **THEN** startup fails schema validation naming the unsupported configuration path

#### Scenario: Session-capable Streamable HTTP revision negotiates

- **WHEN** a configured server negotiates `2025-03-26`, `2025-06-18`, or `2025-11-25`
- **THEN** Stead uses the negotiated session-capable Streamable HTTP revision

#### Scenario: Modern sessionless revision is not silently approximated

- **WHEN** a server supports only MCP `2026-07-28`
- **THEN** its tools remain unavailable under this capability with a closed protocol-unsupported reason
- **AND** Stead does not emulate the modern wire shape or fall back to deprecated HTTP+SSE

### Requirement: MCP tool ids are stable, provider-safe, and collision-free

Every admitted MCP tool SHALL have an id produced by the provider-independent `mcp-tool-id-v1` algorithm; provider selection SHALL NOT affect the mapping. The configured ASCII server id SHALL be preserved byte-for-byte. The discovered tool name SHALL be Unicode-NFKC-normalized, each maximal run outside ASCII `[A-Za-z0-9_-]` SHALL be replaced with `_`, leading and trailing `_` SHALL be removed, and ASCII letter case SHALL be preserved. The final id SHALL be `mcp__<server>__<tool>` and at most 64 ASCII characters; 64 SHALL be the fixed provider-independent executable limit for this capability. Empty or overlength results SHALL be refused rather than truncated or suffixed. Collisions SHALL be detected under ASCII case-folding across the composed catalog, and every member of a colliding set SHALL be refused before advertisement. `mcp-tool-id-v1` SHALL govern runtime identities and the exact ids in minimal committed-turn availability records. A future mapping change requires an explicit identity/migration contract without rewriting historical call identities.

Startup parsing of `tools.permissions` keys that begin with `mcp__` SHALL enforce that exact keys use the same grammar, length, and canonical tool-segment rules, but SHALL NOT require the server id to match a currently configured server. It SHALL recognize only `mcp__<server>__*` as a namespace wildcard, where `<server>` is any canonical server id valid under the `mcp-tool-id-v1` server-id grammar and `*` is the complete offer-only tool segment. A valid server id SHALL be accepted whether or not a server with that id is currently configured or discovered. Wildcards SHALL NOT change `mcp-tool-id-v1` or become executable tool ids. A future provider adapter with a stricter limit SHALL add an explicit provider capability/validation path and SHALL NOT silently change `mcp-tool-id-v1`.

#### Scenario: Tool receives a namespaced id

- **WHEN** server `web` declares tool `search`
- **THEN** the admitted Stead tool id is `mcp__web__search`

#### Scenario: Normalization collision is refused

- **WHEN** two discovered source names would normalize to the same Stead tool id
- **THEN** neither ambiguous declaration is advertised or executable
- **AND** valid non-colliding siblings remain eligible

#### Scenario: Provider-incompatible id is refused

- **WHEN** a generated id violates an executable provider's tool-name constraints
- **THEN** that tool is refused before worker attempt advertisement or a successful availability-state record

#### Scenario: Public normalization mapping is deterministic

- **WHEN** server `web` declares tool `Find／Docs` using the full-width slash code point
- **THEN** `mcp-tool-id-v1` maps it to `mcp__web__Find_Docs`
- **AND** every provider and startup key parser observes that same id

#### Scenario: Case-folded collision is refused

- **WHEN** admitted source names would produce ids differing only by ASCII letter case
- **THEN** every member of that colliding set is refused without a suffix

#### Scenario: An offer does not require a configured server

- **WHEN** a `tools.permissions` key is an exact MCP id or namespace wildcard with a grammar-valid server id and no currently configured server
- **THEN** startup validation succeeds and the key offers that id or namespace
- **AND** the key creates no tool identity or unavailable declaration by itself

### Requirement: Discovery is complete, bounded, and isolated

Every MCP operation, on both transports, SHALL enforce a fixed v1 limit of 1 MiB consumed before JSON/JSON-RPC parsing: for a remote transport, per non-streaming response body or SSE event; for a local stdio transport, per unterminated line accumulated since the last successfully framed message. The adapter SHALL supply the pinned HTTP transport with a bounded `fetch` implementation that wraps every returned `Response` before the package consumes it, including non-2xx bodies the package later reads as text; `Content-Length` MAY reject early but SHALL NOT be the sole enforcement. For stdio, Stead SHALL own the child process spawn and the stdout read path itself rather than delegate that piece to the pinned client library, because the library's own stdio reader accumulates a child's output without any pre-parse bound. An overrun on either transport SHALL classify as malformed transport/JSON-RPC input; for stdio, the overrun SHALL also terminate the child process, which is then treated as any other exited stdio server.

Only the aggregate discovery response-byte budget below remains stdio-exempt, because it is a distinct running total across an entire discovery operation that the per-message bound does not itself track; every other limit below SHALL apply to both transports.

Tool discovery SHALL follow pagination until completion under additional fixed v1 limits: a 30-second aggregate deadline; 8 MiB total response bytes for remote transports; 256 tools per page; 1,000 tools total; 256 KiB per serialized raw declaration; schema nesting depth 64; 4 MiB serialized declarations retained for the candidate catalog; a 1,000-page cap; and a repeated-cursor guard. An operation-level budget breach SHALL fail the affected server's entire discovery/refresh and publish no partial catalog. A declaration exceeding only its individual size/depth admission budget SHALL be refused while valid siblings remain eligible. Connection, discovery, or declaration failure SHALL otherwise remain isolated to the affected server or tool. A catalog SHALL become advertisable only after discovery completes and every admitted declaration has passed the generic tool-schema and safety gates; partial pages SHALL never replace the prior catalog.

#### Scenario: Paginated catalog is fully discovered

- **WHEN** a server returns multiple `tools/list` pages with distinct cursors
- **THEN** every page is read before the newly discovered catalog is published

#### Scenario: Repeated cursor terminates discovery

- **WHEN** a server repeats a pagination cursor
- **THEN** discovery stops within the page bound and the server's tools remain unavailable

#### Scenario: One malformed tool is isolated

- **WHEN** one discovered tool has an invalid input schema and a sibling has a valid schema
- **THEN** the invalid tool is refused and the valid sibling remains eligible

#### Scenario: Oversized inbound discovery fails before publication

- **WHEN** a response body, SSE event, page tool count, aggregate byte/tool/catalog budget, or aggregate deadline exceeds its fixed limit
- **THEN** the input is aborted or refused within that bound
- **AND** no partial replacement catalog is advertised

#### Scenario: Oversized stdio message is bounded before parsing

- **WHEN** a stdio server writes bytes without a terminating newline past the 1 MiB pre-parse bound
- **THEN** Stead stops consuming before JSON/JSON-RPC parsing and terminates the child process
- **AND** the server is treated as an exited stdio server, following its unavailable and bounded-retry behavior

#### Scenario: Incomplete discovery is never published

- **WHEN** a later discovery page times out or fails
- **THEN** no partial replacement catalog is advertised
- **AND** the server follows the unavailable and reconnect behavior below

#### Scenario: Post-parse limits still bound a local server

- **WHEN** a stdio server's discovery exceeds the tool-count, per-declaration size, schema-depth, retained-catalog, page-count, or deadline limit
- **THEN** that server's discovery fails within the bound and no partial replacement catalog is advertised

### Requirement: External declarations are neutralized before model use

Descriptions and schema-description prose supplied by an MCP server SHALL be treated as untrusted authored text. After initialization establishes the current protected-value set, those prose values SHALL be secret-redacted and then neutralized at the declaration-building boundary before canonicalization, hashing, receipts, or provider requests, so every consumer observes the same safe declaration. Neutralization SHALL preserve legitimate self-contained markup while preventing externally supplied text from closing an enclosing boundary or forging a reserved structural name. A raw remote tool name containing a protected value SHALL be refused before public id generation. A declaration object key containing a protected value, or protected data outside redaction-safe description prose, SHALL refuse only that tool rather than advertise a rewritten executable contract.

#### Scenario: External description attempts to close a boundary

- **WHEN** a discovered tool description or schema description contains a closing tag it did not open
- **THEN** the unsafe closer is neutralized before the declaration is hashed or sent to a model

#### Scenario: Safe declaration prose remains stable

- **WHEN** the same safe remote declaration is discovered on successive turns
- **THEN** its neutralized canonical declaration and hash are identical

#### Scenario: Secret-bearing remote identity is refused

- **WHEN** a remote tool name or declaration object key contains a protected value or active session id
- **THEN** that tool is refused before id generation, canonicalization, persistence, or advertisement
- **AND** safe sibling declarations remain eligible

#### Scenario: Secret-bearing declaration prose is redacted

- **WHEN** a tool or schema description contains a protected value or active session id
- **THEN** the protected value is replaced before authored-text neutralization and canonicalization
- **AND** the raw prose reaches no receipt, provider request, durable state, diagnostic, or test output

### Requirement: MCP namespace filtering remains exact and lifecycle-safe

A namespace wildcard SHALL match safely admitted canonical exact tool ids by removing the terminal `*` from the boot-validated `mcp__<server>__*` rule, whose server id SHALL satisfy the MCP server-id grammar, and comparing the remaining literal, case-sensitive prefix against only `tool.id`. The complete trailing separator SHALL prevent crossing into a similarly prefixed server id, and the globally reserved `mcp__` prefix SHALL prevent selecting code-owned tools. Matching SHALL NOT reparse ids or inspect source metadata at turn time. Exact and namespace entries of the offered-tool list SHALL act only as boolean eligibility predicates over source inventory. Matching SHALL retain or reject each existing candidate once; it SHALL NOT create identities, bypass declaration admission, expand rules into candidates, or deduplicate distinct inventory candidates before existing collision checks. `tools.permissions` SHALL remain the independent authorization check for each call.

For disconnect and reconnect disclosure, a process SHALL retain the exact identities from the server's last completely published admitted catalog as unavailable source inventory, but MUST immediately withdraw every executor and declaration. Only retained identities matching current offered-tool entries SHALL produce unavailable exact-id manifest entries. A successful complete rediscovery SHALL atomically replace the retained identity set with the newly admitted exact ids, so omitted or refused identities become absent; an initial process lifetime with no successful discovery SHALL retain no identities. Refused declarations SHALL never enter the replacement set.

#### Scenario: Similar server prefix is excluded

- **WHEN** `mcp__web__*` is offered and servers `web` and `webExtra` both publish admitted tools
- **THEN** only exact ids parsed into the `web` namespace match the wildcard

#### Scenario: Overlapping permissions do not duplicate a tool

- **WHEN** one admitted inventory candidate matches both an exact offered entry and its server namespace wildcard
- **THEN** the filter retains that candidate once because matching is a boolean eligibility predicate

#### Scenario: Distinct collision candidates are not deduplicated

- **WHEN** two distinct admitted candidates both match an offered entry and collide under the existing catalog rules
- **THEN** offer filtering preserves both for collision refusal rather than selecting one

#### Scenario: Refused declaration remains invisible

- **WHEN** a declaration from an offered namespace fails schema, collision, secret, or other admission checks
- **THEN** its id and declaration enter neither the executable catalog nor the current runtime availability state used for comparison against the most recent prior dispatched Run's id/state record

#### Scenario: An exact offer does not manufacture identity

- **WHEN** an exact MCP offered entry names an id absent from both the fresh process's admitted or remembered source inventory and the comparison record of the most recent prior Run that dispatched a model request
- **THEN** that id enters neither the executable catalog nor the current runtime availability comparison input

#### Scenario: Disconnect retains identity but not authority to call

- **WHEN** a previously admitted wildcard-selected tool's server disconnects
- **THEN** the next worker attempt may record that exact id as unavailable and disclose the corresponding transition
- **AND** no stale executor or declaration is advertised or callable

#### Scenario: Reconnect replaces the remembered exact set

- **WHEN** fresh complete rediscovery succeeds after a disconnect
- **THEN** the newly admitted exact ids replace the server's remembered set atomically
- **AND** later attempts compare their runtime state with the most recent prior dispatched Run's id/state record to disclose added, recovered, removed, or still-unavailable identities using the existing exact-id availability semantics

#### Scenario: Offline first start invents nothing

- **WHEN** a process starts with an exact or namespace offered entry but has never successfully discovered that server
- **THEN** no unavailable exact tool id is fabricated from either offer form

#### Scenario: Patterns never enter durable or model-facing state

- **WHEN** a wildcard-selected tool is advertised or invoked in memory, or its exact id/state or actual call is recorded
- **THEN** every such surface contains only its exact canonical tool id and exact admitted declaration where applicable
- **AND** the wildcard remains only in restart-applied instance configuration

This requirement SHALL not authorize persistence of tool definitions. MCP schemas and descriptions remain in worker memory; only the minimal id/state record written when a Run dispatches a model request and ordinary call/result/reminder history may persist.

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

### Requirement: MCP credentials and secret-bearing payloads never escape

Instance administrators MAY authenticate an MCP server with static headers whose values use Stead's existing `{env:…}` and `{path:…}` interpolation. Protected header values and session identifiers SHALL remain transport-only and SHALL NOT be disclosed to end users or models. Each remote server's private protected-value set SHALL contain the non-empty resolved value of every `{env:…}` / `{path:…}` token in its `url`, the non-empty trimmed resolved value of every such token in its `headers` (the HTTP runtime trims a header value before sending it, and the trimmed form is a substring of the untrimmed one), the non-empty trimmed whole value of every `Authorization`, `Proxy-Authorization`, or `Cookie` header (names matched ASCII case-insensitively) whether literal or interpolated, and its active session id. Other literal header text SHALL NOT be protected: protected values are matched as substrings across tool traffic, so protecting a non-secret literal such as `X-MCP-Readonly: true` would redact every occurrence of `true` from results and refuse calls whose arguments contain it. Protected values MUST NOT appear in public tool identities, declarations, logs, diagnostics, context receipts, run events, persisted errors, model-facing content, or test output.

Before any MCP declaration, call argument, result, or error object from either transport enters a logging, persistence, or model-context path, Stead SHALL apply the protected-value boundary. String leaves SHALL replace direct occurrences; a non-string JSON scalar whose canonical JSON spelling exactly equals a protected value SHALL be replaced as a whole with the same JSON-string redaction marker. This replacement SHALL preserve object/array container topology and safe keys but MAY change the matching scalar leaf type; secrecy SHALL take precedence over fidelity to the server's output schema after redaction. Redaction SHALL occur before truncation or serialization so no alternate typed representation preserves a direct secret echo.

An object key containing a protected value SHALL NOT be rewritten. A declaration containing such a key SHALL be refused. A call argument containing such a key SHALL be rejected before execution on either transport. A result or error containing such a key SHALL settle the affected call as a generic `execution_failed` observation without persisting or displaying the raw payload; it SHALL NOT withdraw an otherwise healthy server. Safe sibling declarations and calls SHALL remain unaffected.

#### Scenario: Server echoes an authorization header

- **WHEN** an MCP error response echoes a configured authorization value
- **THEN** the value appears in no log, durable event, tool result, receipt, or model request

#### Scenario: Tool payload contains a configured secret

- **WHEN** tool arguments or results contain a configured secret value
- **THEN** every persisted and model-facing representation contains a redaction marker instead of the value

#### Scenario: Secret-bearing object key fails the containing unit

- **WHEN** a declaration, call argument, result, or error object has a key containing a protected value or active session id
- **THEN** Stead refuses that declaration, rejects that argument before execution, or settles that result/error as generic `execution_failed` according to its stage
- **AND** the raw key and containing payload reach no durable, diagnostic, model-facing, or test surface
- **AND** safe sibling tools and a healthy server remain available

#### Scenario: Typed scalar echo is redacted

- **WHEN** an interpolated protected value such as `123`, `true`, or `null` is echoed as the corresponding JSON scalar inside a structured result
- **THEN** the matching leaf becomes the JSON-string redaction marker before serialization even though its scalar type changes
- **AND** the containing object/array topology and keys remain intact while the secret reaches no durable or model-facing surface

#### Scenario: Literal non-credential header value is not protected

- **WHEN** a remote server is configured with a literal non-credential header such as `X-MCP-Readonly: true` and its results contain `true` as text or as a JSON boolean
- **THEN** that header value is not in the server's protected-value set
- **AND** those results reach the model and durable state unredacted, and calls whose arguments contain `true` are not refused

#### Scenario: Session id remains private

- **WHEN** a server assigns an MCP session id
- **THEN** the id joins that server's protected-value set for the life of the session
- **AND** it is used only by the transport and never appears in public identity, declarations, diagnostics, durable state, model context, or test output

### Requirement: MCP acceptance is proven locally and against a gated real service

The capability SHALL ship with a deterministic local Streamable HTTP fixture covering initialization, paginated discovery, successful call/result mapping, malformed declarations, disconnect, reconnect, withdrawal, and close. Browser acceptance SHALL prove that an ordinary chat can invoke a generic MCP search tool, use its result, and preserve the tool activity across refresh/history replay. A credential-gated real-service evaluation SHALL demonstrate current sourced web evidence without printing or persisting credentials.

#### Scenario: Deterministic fixture covers lifecycle

- **WHEN** the local MCP acceptance suite runs without external credentials
- **THEN** it deterministically verifies discovery, call, mapping, failure isolation, disconnect, reconnect, withdrawal, and close

#### Scenario: Browser chat survives refresh

- **WHEN** a browser chat invokes the fixture search tool and the page refreshes after completion
- **THEN** the answer and settled tool activity reconstruct from durable history

#### Scenario: Real search evaluation is explicitly gated

- **WHEN** real-search credentials are absent
- **THEN** the external evaluation does not run
- **AND** deterministic local acceptance remains runnable

### Requirement: Operators can configure local stdio MCP servers

The instance configuration SHALL accept named local MCP servers that Stead runs as child processes and communicates with over stdin and stdout. Each such server SHALL be launched from an executable and an ordered argument list, never from a shell-interpreted command string. A configured stdio server SHALL have the same independent lifecycle guarantee as a remote one: a server that fails to launch, fails to initialize, or exits MUST NOT prevent startup, native-tool use, answer-only Runs, or another MCP server from operating.

Every process that resolves MCP tools SHALL run its own child process per configured stdio server, because the executing worker resolves each attempt from its own live catalog.

Discovery, declaration admission, tool-id composition, offer filtering, and in-memory within-attempt drift refusal SHALL behave identically for stdio and remote servers. Neither transport SHALL persist schemas or descriptions as an execution catalog. Both transports SHALL use the same offer eligibility and `tools.permissions` authorization rules; transport type or remote-authored claims SHALL NOT grant authority or safety classification.

A stdio server SHALL be subject to the same negotiated-revision limits as a remote one, and a server negotiating a revision outside the supported set SHALL become unavailable with the closed protocol-unsupported reason rather than being used.

#### Scenario: Configured local server connects

- **WHEN** an operator configures a stdio entry whose executable starts and speaks a supported MCP revision
- **THEN** Stead launches the child process, initializes an independent MCP client over its stdio streams, and discovers its tools

#### Scenario: Failing executable does not block the instance

- **WHEN** a configured stdio entry names an executable that does not exist
- **THEN** the instance still starts and serves answer-only and unrelated native-tool Runs
- **AND** tools from that server remain unavailable

#### Scenario: Command is not shell-interpreted

- **WHEN** a stdio entry's executable name or an argument contains shell metacharacters
- **THEN** they are passed to the child process as literal argument text and no shell evaluates them

#### Scenario: Unsupported revision over stdio stays unavailable

- **WHEN** a stdio server negotiates a revision outside `2025-03-26`, `2025-06-18`, and `2025-11-25`
- **THEN** its tools remain unavailable with the protocol-unsupported reason
- **AND** Stead stops the child process rather than using the connection

### Requirement: A stdio server's environment is exactly what configuration declares

Stead SHALL construct a stdio server's environment from the values that entry declares, merged over the MCP client library's base environment allowlist and nothing else.

That allowlist is a small, fixed set of variables the library copies from Stead's own environment so a child can locate its executable and home directory — on POSIX exactly `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM`, and `USER`. Each of those six SHALL be inherited by the child when Stead's own environment defines it with a value that is not shell-function-shaped, since the library skips an undefined or `()`-prefixed value rather than synthesizing one; Stead SHALL NOT fabricate a value the parent does not have. A declared value SHALL override an inherited one. Every **other** variable in Stead's environment SHALL be absent from the child unless the entry declares it: Stead SHALL NOT pass its ambient process environment through, so a credential such as the datastore URL or a provider key SHALL NOT reach a child process merely because Stead itself holds it.

This SHALL hold as a secrecy mechanism, not only as a convention: a value Stead never resolved cannot be recognized in a child's output, so ambient inheritance would create diagnostic output Stead is unable to redact.

#### Scenario: Ambient variable outside the base allowlist is not inherited

- **WHEN** Stead's own process environment contains a variable outside the base allowlist that a stdio entry does not declare
- **THEN** that variable is absent from the child process's environment

#### Scenario: Base-allowlist variable is inherited

- **WHEN** Stead's environment defines `PATH` and a stdio entry declares none
- **THEN** the child process still receives Stead's `PATH`, so a bare executable name resolves

#### Scenario: Undefined allowlist variable is not fabricated

- **WHEN** Stead's environment does not define `TERM` and a stdio entry declares none
- **THEN** `TERM` is simply absent from the child rather than synthesized

#### Scenario: Declared value overrides the inherited one

- **WHEN** a stdio entry declares a variable that is also in the base allowlist
- **THEN** the child receives the declared value rather than Stead's

#### Scenario: Declared variable reaches the child

- **WHEN** a stdio entry declares an environment variable
- **THEN** that variable is present in the child process's environment with the resolved value

### Requirement: Secret interpolation marks a stdio value as protected

The resolved value of every `{env:…}` / `{path:…}` secret-interpolation token appearing in a stdio entry's `command`, `args`, or `env` SHALL join the protected-value set that already covers remote request headers. Literal configuration text SHALL NOT be protected, in any of those fields. Interpolation is therefore the operator's declaration that a value is sensitive, and writing a value literally is the operator's declaration that it is not.

Where a token is only part of a field's text, the protected value SHALL be the resolved token's own value rather than the surrounding text, so that a server echoing the bare secret is still recognized.

A protected value SHALL NOT appear in model input, user-visible receipts, run events, persisted errors, or logs. For an operator-configured stdio entry, startup failures concerning these fields SHALL name only the configuration path. Workspace entries SHALL follow `Workspace MCP configuration is portable and protects interpolated values`: an unresolvable token makes that server unavailable with a diagnostic naming the variable or file location but never the resolved value.

This rule deliberately differs from the remote-header rule, under which a credential header's whole value is protected regardless of origin. Arguments and environment values legitimately carry non-secret text — flags, paths, and ports — and protected values are matched as substrings across tool traffic, so protecting a low-entropy literal would refuse legitimate tool calls and corrupt legitimate results. `args` interpolation SHALL therefore remain permitted rather than restricted to `env`: a mechanical restriction cannot distinguish a legitimately interpolated non-secret argument from a credential, and Stead's own protected-value redaction still applies equally to a secret resolved into either field. Three consequences SHALL be documented for operators rather than left to be discovered:

- Interpolating a low-entropy value, such as a per-deployment directory, makes that string protected everywhere, which can refuse tool calls naming it and redact it from results. Writing such a value literally is the remedy.
- A secret written literally instead of interpolated is not protected, and would therefore not be redacted from that server's diagnostic output. Secrets are always to be interpolated, never inlined.
- A resolved `args` value becomes that child process's argv, which on a POSIX host is world-readable via `/proc/<pid>/cmdline` (mode 444) to any process on the host, unlike `env` (`/proc/<pid>/environ`, mode 400, readable only by the owning user or root). Stead's protected-value redaction covers what Stead itself logs, persists, and sends to a model; it does not and cannot prevent another process on the same host from observing a live child's command line. A credential SHALL therefore be interpolated into `env`, never `args`.

#### Scenario: Interpolated secret is protected

- **WHEN** a stdio entry interpolates a secret into an environment value or an argument
- **THEN** the resolved value is present in that child process's environment or argument list
- **AND** it is treated as a protected value by every downstream surface

#### Scenario: Literal argument text is not protected

- **WHEN** a stdio entry declares a literal argument such as a root directory
- **THEN** that text is not added to the protected-value set
- **AND** tool calls and results naming it are neither refused nor redacted

#### Scenario: Only the interpolated segment is protected

- **WHEN** an argument combines literal text with an interpolated secret
- **THEN** the protected value is the resolved token's own value, not the whole argument

#### Scenario: Secret-bearing configuration error stays opaque

- **WHEN** an operator-configured stdio entry's interpolation fails for its environment value or argument
- **THEN** startup fails naming the configuration path without printing the resolved or partially resolved value

#### Scenario: A credential interpolated into args is redacted from Stead but visible in argv

- **WHEN** an operator interpolates a secret into a stdio entry's `args` rather than its `env`
- **THEN** the resolved value is still protected by every Stead-owned surface — logs, diagnostics, receipts, model input
- **AND** it is nonetheless present in the child process's argv, observable by another process on the same host through `/proc/<pid>/cmdline`, which no application-level redaction can prevent

### Requirement: stdio diagnostic output is captured, bounded, and sanitized

Stead SHALL capture a stdio server's diagnostic output stream rather than letting it reach Stead's own diagnostic stream directly, and SHALL begin capturing before the child is initialized so that early startup output is not lost. Captured output SHALL be bounded, so that a server emitting output without limit cannot exhaust Stead's memory.

Captured output SHALL pass through protected-value sanitization before it is recorded anywhere, and SHALL be attributed to its configured server name. Captured output SHALL NOT reach model input, user-visible receipts, run events, or persisted Run state; it is operator diagnostic material only.

#### Scenario: Startup failure output is available to the operator

- **WHEN** a stdio server writes an error to its diagnostic stream and exits before initializing
- **THEN** that output is recorded for the operator, attributed to the configured server name

#### Scenario: Echoed secret is redacted

- **WHEN** a stdio server writes a declared environment secret to its diagnostic stream
- **THEN** the recorded output does not contain that value

#### Scenario: Unbounded output does not exhaust memory

- **WHEN** a stdio server writes diagnostic output continuously
- **THEN** Stead retains only a bounded amount of it

### Requirement: stdio launch failures retry a bounded number of times

A stdio server that fails to launch, fails to initialize, or exits after connecting SHALL be retried a bounded number of times with an increasing delay, and SHALL then settle as unavailable rather than being retried indefinitely. Settling as unavailable SHALL use the existing unavailability disclosure; this requirement introduces no new unavailability reason.

The attempt budget SHALL be restored only by a session that demonstrated stability, not by any successful discovery. A child that initializes, completes discovery, and then exits SHALL consume budget on each such cycle, so that a server crash-looping after a successful start settles like any other persistent failure. A session that held its connection beyond a defined stability threshold SHALL restore the budget when it ends, so an isolated disconnection after a long healthy run is still treated as the momentary blip it is. The threshold SHALL exceed the combined delay of the fast retries, so that a server cycling through the ladder cannot earn a fresh budget by reaching the end of it.

Because Stead processes are long-running and expose no operator reinitialization surface, a settled stdio server SHALL remain scheduled on the periodic occasion defined by the reconnect requirement, and each such tick SHALL make one recovery attempt. A successful attempt SHALL restore the server through complete discovery, and its attempt budget SHALL be restored on the stability terms above rather than by the attempt itself; a failed attempt SHALL leave it settled until the next tick. Recovery latency is therefore bounded by that interval rather than being immediate, which is accepted: the bounded fast retry already covers a momentary blip, and this path exists for a condition that outlives it — a dependency that came up late, a registry or registry-mirror outage, a corrected host state. Attempts SHALL remain single-flight and SHALL be cancelled by shutdown like any other lifecycle work.

A settled or retrying stdio server SHALL withdraw its callable tools and declarations immediately, retaining its last completely admitted exact ids as process-local unavailable inventory, exactly as a disconnected remote server does. Recovery SHALL require a fresh child process and complete discovery; no stale executor or declaration SHALL be reused.

The reconnect behavior of remote Streamable HTTP servers SHALL be unchanged by this requirement.

#### Scenario: Repeated launch failure settles

- **WHEN** a stdio server fails to launch on every attempt
- **THEN** Stead stops retrying after its bounded attempt budget and reports the server as unavailable

#### Scenario: Crash loop after a successful start still settles

- **WHEN** a stdio server initializes and completes discovery, then exits, repeatedly
- **THEN** each short session consumes attempt budget rather than restoring it
- **AND** the server settles as unavailable instead of being respawned indefinitely

#### Scenario: A long healthy session earns its budget back

- **WHEN** a stdio server holds its connection past the stability threshold and then disconnects once
- **THEN** it retries on the fast bounded ladder rather than being treated as a crash loop

#### Scenario: Settled server is still scheduled

- **WHEN** a stdio server settles as unavailable after exhausting its attempt budget
- **THEN** it remains scheduled on the periodic occasion rather than being dropped from scheduling

#### Scenario: Settled server recovers without a restart

- **WHEN** a settled stdio server's executable becomes launchable again
- **THEN** a subsequent catalog-refresh occasion retries it and, on complete discovery, restores its tools

#### Scenario: Exit withdraws tools immediately

- **WHEN** a connected stdio server's child process exits
- **THEN** its callable tools and declarations are withdrawn immediately
- **AND** its last completely admitted exact ids remain as unavailable inventory for disclosure

### Requirement: stdio child processes are stopped on shutdown

Stead SHALL stop every stdio child process it launched when the instance shuts down, escalating from a graceful stop to a forced termination within a bounded deadline so that shutdown is not delayed indefinitely by an unresponsive server. Stead SHALL NOT wait indefinitely for a child process to exit.

Stead SHALL NOT guarantee termination of processes a configured executable itself spawned. This limitation SHALL be documented for operators rather than silently assumed.

#### Scenario: Unresponsive server does not block shutdown

- **WHEN** a stdio server ignores a graceful stop during shutdown
- **THEN** Stead forcibly terminates it within a bounded deadline and completes shutdown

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

### Requirement: Workspace MCP clients are isolated, generation-keyed, and lifecycle-managed per Chat

Workspace MCP clients SHALL be owned by one Chat in the process executing that Chat's Run and SHALL be keyed by the tuple of Chat, canonical Workspace root, and integer binding generation. The binding generation SHALL increment on every enter that establishes a binding, switch, exit that clears a binding, or detach; a same-root re-entry and an exit on an unbound Chat leave it unchanged. One Chat's Workspace clients, discovered declarations, call state, and results SHALL never be used to serve another Chat or another owner. Workspace tools SHALL be resolved only from the current Chat's matching Workspace client set; they SHALL never be resolved for another Chat merely because server ids match.

Workspace candidates and executors SHALL remain outside the process-wide operator MCP runtime. Attempt composition SHALL take Workspace candidates from the current Chat's client set for its `(chatId, canonical root, generation)` binding, apply shadowing per Chat, and layer that Chat's Workspace executors over the operator executors for the attempt.

A Workspace client set SHALL start when the Chat enters the Workspace or, if it is not running in the current process, at the start of a Run for a bound Chat. At every attempt start, the executing process SHALL compare every client it holds for that Chat with the current binding, stop and discard each client whose Chat, canonical root, or generation does not match, and start clients keyed to the current binding before composing the Run's available tools. A process other than the one executing the binding change SHALL discard stale clients at its next attempt for that Chat or at the 30-minute idle timeout.

Each new Workspace client start SHALL re-read the current Workspace MCP configuration and reapply interpolation. A same-root re-entry is a no-op success returning the current state; it SHALL neither restart clients nor re-read Workspace configuration. Exit, switch, and detach SHALL stop the old clients in the executing process after the new binding or clear commits; other processes SHALL discard them through the generation check. A subsequent Run for a still-bound Chat SHALL start its matching clients again before composing the Run's available tools. Failure to start or discover a Workspace server SHALL leave the Workspace binding intact and report that server as unavailable; it SHALL NOT fail Workspace entry or prevent unrelated tools from operating.

Starting a Workspace MCP server SHALL NOT require a separate per-server permission check. Permission to enter the Workspace SHALL be the trust decision for reading and starting that Workspace's MCP configuration, including each later client start. This SHALL NOT waive the offer eligibility gate or `tools.permissions` authorization for any MCP tool call.

#### Scenario: Entry starts clients for its Chat

- **WHEN** a Chat successfully enters a Workspace containing a valid MCP server
- **THEN** the executing process starts a Workspace MCP client keyed to that Chat, canonical root, and binding generation
- **AND** the entry result reports that server's state

#### Scenario: Bound Chat starts matching clients in a new process

- **WHEN** a Run starts for a bound Chat whose matching Workspace clients are not running in that process
- **THEN** that process discards any stale clients for the Chat
- **AND** it starts clients keyed to the current binding before composing available tools

#### Scenario: Generation mismatch discards stale clients in another process

- **WHEN** another process holds Workspace clients for a Chat at an older root or binding generation and a later attempt observes a different current binding
- **THEN** that process stops and discards the stale clients and their declarations
- **AND** it starts only clients keyed to the current binding, if the Chat remains bound

#### Scenario: Idle clients stop and restart on the next Run

- **WHEN** a Chat has no Run in the executing process for 30 minutes and later runs again while still bound
- **THEN** its idle Workspace clients have been stopped
- **AND** its next Run re-reads Workspace configuration and starts a fresh matching client set before composing available tools

#### Scenario: Exit, switch, and detach stop current clients

- **WHEN** the Chat exits or switches Workspace, or detaches, and the new binding or clear commits with a new generation
- **THEN** the executing process stops the clients for the previous binding and withdraws their tools
- **AND** other processes discard those stale clients at their next attempt for the Chat or at the 30-minute idle timeout

#### Scenario: Same-root re-entry preserves clients and configuration

- **WHEN** a Chat is already bound to canonical root `machine://devl/workspace` and enters `machine://devl/workspace` again
- **THEN** the operation succeeds with the current Workspace state
- **AND** it does not restart clients or re-read Workspace configuration

#### Scenario: A new client start re-reads Workspace configuration

- **WHEN** a bound Chat needs a new client set after a process change, idle stop, or stale-generation discard
- **THEN** the executing process reads the current Workspace MCP files before starting those clients
- **AND** it does not reuse a prior process's configuration or declarations

#### Scenario: Server start uses Workspace entry as the trust decision

- **WHEN** `enter_workspace` permission is granted but no `tools.permissions` group authorizes a tool from a configured Workspace server
- **THEN** the server may start and be reported as available
- **AND** a call to its tool is rejected without an accepting permission

#### Scenario: Chat B does not receive Chat A's Workspace tools

- **WHEN** Chat A has started Workspace MCP clients and Chat B runs in the same process without those clients
- **THEN** Chat B receives no Workspace declarations, clients, call state, or results belonging to Chat A
- **AND** Chat B uses only its own eligible tools

#### Scenario: Another owner does not receive Workspace clients

- **WHEN** two different owners have Chats running in the same process
- **THEN** neither owner's Workspace clients or tool state are available to the other owner's Chat

#### Scenario: Chats with matching server ids use their own Workspace executors

- **WHEN** Chat A and Chat B are bound to different Workspaces in one process and each Workspace defines server id `web` with an admitted tool of the same id
- **THEN** Chat A's call to that tool is executed by Chat A's Workspace server and Chat B's call is executed by Chat B's Workspace server
- **AND** neither Chat receives the other Chat's declaration, client, call state, result, or executor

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

### Requirement: A read-only attempt starts and uses no Workspace MCP client

A `read-only` attempt MUST NOT start a Workspace MCP server, at attempt start or at Workspace entry. It MUST NOT use, hold, or take tools from a Workspace MCP client that another attempt started. Thus the attempt has no Workspace MCP declaration. The attempt MUST still stop the stale clients of the Chat at attempt start. For a `read-only` attempt, this rule MUST take precedence over each rule that starts Workspace MCP clients.

#### Scenario: A bound Workspace starts no server process

- **WHEN** a Chat is bound to a Workspace whose `.mcp.json` declares a stdio server
- **AND** a Run of that Chat whose mode is `read-only` starts
- **THEN** the system starts no process for that server
- **AND** the attempt declares no tool of that server

#### Scenario: A client that a default Run started is not used

- **WHEN** a `default` Run started the Workspace MCP clients of a Chat in a worker
- **AND** the next Run whose mode is `read-only` of the Chat executes in the same worker
- **THEN** the `read-only` attempt declares no Workspace MCP tool
- **AND** the declarations of the attempt are the same as in a worker that never started those clients

#### Scenario: A stale client stops in a read-only attempt

- **WHEN** a worker holds a Workspace MCP client of a Chat for an earlier binding generation, and a `read-only` attempt of that Chat starts
- **THEN** the worker stops that client

#### Scenario: The next default Run starts the clients again

- **WHEN** a Run whose mode is `read-only` of a bound Chat ends, and the owner then sends a `default` turn
- **THEN** the `default` attempt starts the Workspace MCP clients of the binding before it composes its tools

### Requirement: Workspace entry reports a server that read-only did not start

A `read-only` attempt MUST list the configured Workspace MCP servers once for each binding: at attempt start, or at the entry that sets the binding. Each listed server is `unavailable` with reason `not started in a read-only Run`. A server or file that the configuration reports as unavailable MUST keep its own reason. The listing MUST start no process. The entry result MUST report this listing.

#### Scenario: The entry result names the reason

- **WHEN** a `read-only` attempt enters a Workspace whose `.mcp.json` declares the server `docs`
- **THEN** the entry result reports `docs` with state `unavailable` and reason `not started in a read-only Run`

#### Scenario: A Machine Workspace reports the reason

- **WHEN** a `read-only` attempt enters `machine://devbox/repo`, and the Workspace configuration on that Machine declares the server `docs`
- **THEN** the entry result reports `docs` with state `unavailable` and reason `not started in a read-only Run`
- **AND** the Machine starts no server process

#### Scenario: A malformed configuration keeps its diagnostic

- **WHEN** a `read-only` attempt enters a Workspace whose `.mcp.json` is not valid JSON
- **THEN** the entry result reports that file as unavailable with its diagnostic, not with the read-only reason

#### Scenario: A same-root re-entry reports the read-only state

- **WHEN** a `default` Run started the Workspace MCP clients of a Chat, and a `read-only` attempt then enters the same root again
- **THEN** the entry result reports each server as `unavailable` with reason `not started in a read-only Run`
- **AND** the attempt reads no Workspace configuration for that re-entry and takes no tool from the clients that the `default` Run started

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

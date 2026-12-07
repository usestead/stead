## MODIFIED Requirements

### Requirement: Tool registry with mandatory safety classification

Every registered tool MUST declare a safety classification from the SPEC section 13.5
set. That set contains `read_only`, `write_low_risk`, `write_high_risk`,
`execute_code`, `external_send`, `financial_or_sensitive`, `admin`, and
`unverified`. The loop MUST execute an offered `read_only` tool only when
the `tools.permissions` policy of that process also allows the invocation. The
loop MUST execute an exact code-owned tool that an approved alpha-native
capability registers only under the same condition.

An MCP tool MUST declare `unverified`. The system MUST determine its eligibility
by an admitted MCP declaration. The exact id of that declaration MUST match an
exact entry or a validated namespace rule of the offered-tool list. A `read_only`
classification MUST NOT determine that eligibility. An MCP invocation MUST
execute only when its tool is offered. The `tools.permissions` policy of
the process that executes it MUST also allow that invocation.

The initial native set is `read` with `read_only`, plus `edit` and
`write` with `write_low_risk`. A later native capability, such as bash, MUST
declare its own exact tools and its own retry policy. A classification alone
MUST NOT admit any other write tool or execution tool.

An alpha-native tool carries explicit Machine authority for paths on Machines. It also
carries owner-scoped Knowledge authority for `kb://` locators. `read` alone
carries owner-scoped, read-only media authority for `media://` locators. That
authority resolves only the media of the Run owner. These tools are not a
general permission engine. Their Machine authority MUST NOT grant authority to
MCP tools.

The candidate resolver MUST admit `read`, `edit`, and `write` whenever they are offered. A native tool MUST NOT be offered when `machines.default` is absent, so a Machine can always serve a path. That absence MUST NOT fail startup. Skill, web, `media://`, and `kb://` locators need no Machine. When the current Machine is unreachable, a path on it MUST still fail closed with `machine_unavailable`.

`search` is a code-owned `read_only` tool that MUST NOT need `machines.default`. The `search-tool` capability owns its scopes, its admission rules, and the outcome of a scope without a Machine. A configured Knowledge root alone admits no host-capability tool. `bash`, `enter_workspace`, `exit_workspace`, and every other host-capability tool MUST need `machines.default`.

The exact host-capability set MUST include `enter_workspace` and
`exit_workspace`. `enter_workspace` MUST have the `execute_code` classification,
and `exit_workspace` MUST have the `write_low_risk` classification. Both MUST
bind the Chat to a configured Machine, as `workspace-entry` states. An
`enter_workspace` call that carries a `worktree` object MUST append a
`native.attempt` with the `worktree` operation before it calls
`git.worktreeAdd`. It MUST append the `native.result` of that attempt in the
transaction that stores the worktree rows and the bound root. A redelivered Run
that carries that attempt MUST still fail as `outcome_unknown` under the
canonical rule for a recorded `native.attempt`.

A known worktree failure MUST append its typed `native.result` in its own
transaction. A known failure writes no worktree, catalog, lease, or binding row.
A git error, a refusal, and a classified timeout are known failures. The
`native.result` MUST stay absent only for a genuinely unknown outcome. A
redelivered Run whose attempt has a durable `native.result` MUST settle its open
worktree call from that result under the canonical settlement rule. The recorded
result MUST remain the settlement source for that call.

The system MUST NOT retry that call idempotently. A redelivered Run MUST NOT
replay its loop and MUST NOT create a second worktree. An `exit_workspace` call
MUST NOT record a `native.attempt`. An `enter_workspace` call without a
`worktree` object MUST NOT record one either. Both calls MUST stay idempotent
over Chat state when a retry follows the commit of their state change.

Every MCP gate for source inventory, advertisement, executable bind, and
unavailable state MUST use source admission, the offered-tool list, and per-call
`tools.permissions` as applicable. An MCP gate MUST NOT require or infer a
`read_only` classification or attestation. An unavailable MCP declaration MUST
retain at most its exact identity for availability disclosure, without an
executable bind.

The `mcp__` tool-id prefix is reserved for ids that the MCP capability produces.
A code-owned entry or another non-MCP registry entry with that prefix MUST fail
registration. A permission match on the id alone then cannot grant authority
across source kinds.

#### Scenario: Read-only tool executes

- **WHEN** the model calls an offered tool with the `read_only`
  classification, and the invocation passes the execution permission policy
- **THEN** the tool executes

#### Scenario: Alpha native file tool executes only in its host capability

- **WHEN** an exact code-owned native host tool, such as
  `enter_workspace` or `exit_workspace`, is offered, and `machines.default` is configured
- **AND** the invocation passes the execution permission checks
- **THEN** the tool executes with the Machine authority that the capability declares
- **AND** the system does not replace it with a hosted path or a remote MCP
  operation

#### Scenario: Native tools are admitted by Knowledge root alone

- **WHEN** a process has a configured Knowledge root, `read`, `edit`, and `write` are offered, and its
  current Machine is unreachable
- **THEN** the Knowledge root alone serves the three tools for `kb://` locators
- **AND** each call executes only when its `tools.permissions` policy allows it
- **AND** a call without an allow match receives `permission_denied`
- **AND** an absolute path fails closed with `machine_unavailable`

#### Scenario: Read is admitted when it is offered alone

- **WHEN** a process has no configured Knowledge root, `machines.default` is
  configured, and `tools.permissions` sets `edit` and `write` to `false`
- **THEN** the system advertises `read`, and `read` serves web locators under its
  permission policy
- **AND** the system does not advertise `edit` or `write`, because they are fully denied

#### Scenario: Knowledge root does not admit bash

- **WHEN** a process has a configured Knowledge root and no `machines.default`
- **THEN** startup succeeds and `bash` is not offered
- **AND** no Run advertises or executes `bash`

#### Scenario: Non-read-only tool is refused even when offered

- **WHEN** a non-MCP tool has a classification other than `read_only`, and it is
  outside the exact approved host-capability set
- **AND** the tool is registered, and the model requests it
- **THEN** the system does not advertise the tool and does not execute it
- **AND** a direct request receives a recorded non-fatal refusal

#### Scenario: Unclassified tool cannot register

- **WHEN** a tool without a classification is registered
- **THEN** registration fails at startup

#### Scenario: Duplicate tool id cannot register

- **WHEN** two tools register the same id
- **THEN** registration fails at startup and names the id

#### Scenario: Code-owned tool cannot occupy the MCP namespace

- **WHEN** a code-owned registry entry has an id that starts with `mcp__`
- **THEN** registration fails at startup and names the reserved prefix

#### Scenario: Write-capable MCP tool executes under both gates

- **WHEN** an MCP source supplies an admitted write-capable declaration, and its
  exact id matches an offered entry
- **AND** the invocation passes the `tools.permissions` policy of the process
  that executes it
- **THEN** the tool executes despite its `unverified` classification

#### Scenario: Read serves media locators without host or Knowledge authority

- **WHEN** a process has no configured Knowledge root, its current Machine is
  unreachable, and `read` is offered
- **AND** the Run owner reads `media://<id>` of an image that the owner holds
- **THEN** `read` returns the image result when its permission policy allows the
  call
- **AND** a call without an allow match receives `permission_denied`

#### Scenario: Media authority does not cross owners

- **WHEN** the Run of user A reads `media://<id>` of an image that user B owns,
  under a policy that allows the locator text
- **THEN** the call returns `not_found`, exactly as for an id that does not exist
- **AND** no bytes or descriptor fields of the image of user B reach user A

#### Scenario: Media authority is read-only

- **WHEN** `edit` or `write` targets a `media://` locator
- **THEN** the call returns the current unsupported-operation error
- **AND** no media object changes and no stored variant changes

#### Scenario: Search is admitted by any serving backend

- **WHEN** `search` is offered, the process has a configured skill
  source and no Knowledge root, and its current Machine is unreachable
- **THEN** the system advertises `search`
- **AND** a host scope reports `unavailable` with reason `machine_unavailable`
- **AND** a `kb://` scope reports `unavailable` with reason `knowledge_space_unavailable`

#### Scenario: A worktree entry records one worktree attempt

- **WHEN** an `enter_workspace` call carries a `worktree` object
- **THEN** the worker appends a `native.attempt` with the `worktree` operation
  before it calls `git.worktreeAdd`
- **AND** it appends the `native.result` of that attempt in the transaction that
  stores the worktree rows and the bound root
- **AND** a redelivery of that Run fails as `outcome_unknown` without a replay of
  the loop and creates no second worktree

#### Scenario: A recorded worktree result settles a redelivered call

- **WHEN** a worktree attempt recorded its typed `native.result`, and the Run is
  redelivered
- **THEN** the Run fails as `outcome_unknown` without a replay of the loop
- **AND** its open worktree call settles from the recorded `native.result`
- **AND** no second worktree is created

#### Scenario: A plain entry and an exit stay idempotent

- **WHEN** an `enter_workspace` call carries no `worktree` object, or an
  `exit_workspace` call occurs
- **THEN** the call records no `native.attempt`
- **AND** a retry after the commit of its state change succeeds without change
  over Chat state

### Requirement: Model-authored tool intent is presentation metadata

The declarations for `bash`, `read`, `edit`, `write`, `search`, `wait`, `stop`, `enter_workspace`, and `web_search` MUST require `i`. It MUST be a nonblank string of at most 120 characters in the canonical declaration. Executor schemas MUST remain unchanged. Before validation, admission, or execution, the host MUST remove `i` from executor arguments and keep it as display-only intent. It MUST alter no eligibility, permission, native-attempt identity, or MCP argument.

Owner history, events, kept-part replay, and live streams MUST preserve the separate intent field. Public shares, exports, and search MUST omit it. Stored inputs and model-history arguments MUST retain `i` as the model sent it, including refused calls. SDK refusal diagnostics MUST retain their original text. Trusted host calls MUST require no synthetic intent. MCP schemas and server-owned `i` arguments MUST remain unchanged.

#### Scenario: A described command still receives ordinary admission

- **WHEN** a model requests `bash` with an intent and a rejected command
- **THEN** policy rejects the command regardless of that intent
- **AND** admission receives the command without `i`
- **AND** owner history preserves the separate intent and original input

#### Scenario: An internal read does not need model presentation data

- **WHEN** a trusted instruction or skill read supplies only a path
- **THEN** its unchanged executor schema validates and executes it
- **AND** the host invents no intent

#### Scenario: Reconnection preserves the intent beside the real arguments

- **WHEN** events or Continue reconstruct a tool part with intent
- **THEN** that intent and its input agree with owner history

#### Scenario: A later request shows the model its own intent

- **WHEN** an earlier call has `i: "Checking files"`
- **THEN** later model history retains those exact arguments

#### Scenario: An MCP argument named i keeps its server-defined meaning

- **WHEN** an MCP schema defines and receives `i`
- **THEN** the host neither replaces nor strips that server argument

### Requirement: Code-owned tools stay own-data, and web read and web search are the only code-owned web tools

A query search over Chat scopes MUST search only the Chats of the requesting user. It MUST use the same server-side search service that the web chat search uses. Code-owned tools MUST take authorization identity only from trusted Run context. They MUST stay tenant-scoped by datastore enforcement.

MCP tools can read or change external systems only through the `mcp-tools` capability. Either transport is possible: a remote Streamable HTTP endpoint, or a local server that Stead runs as a child process. The operator MUST configure the source, or permit entry into a Workspace whose MCP configuration supplies it. The loader then offers the namespace of that server.

An exact entry or a namespace wildcard of the offered-tool list MUST decide eligibility for matching, safely admitted MCP declarations. An offer MUST NOT attest that an operation is read-only. The `tools.permissions` policy of the executing process MUST authorize each invocation. MCP execution MUST receive no Stead tenant authorization context.

An operator-configured server MUST receive no credential beyond what the operator configured for it. For a remote server, these are request headers. For a local server, these are declared environment values and arguments. A Workspace MCP server is an explicit exception. Its configuration can interpolate values from the environment and filesystem of the executing process, the Stead process environment included. This is an accepted risk of entry into an audited repository, and `mcp-tools` still protects the resolved values.

A local server also executes with the host privileges of the Stead process, which the operator accepts by its configuration. Stead bounds the protocol that the server speaks, not what the program does. The operator can offer write, send, delete, execute, financial, or administrative MCP operations. Each such invocation MUST still need an applicable `tools.permissions` allow. Stead MUST NOT infer or verify semantic effects from MCP metadata.

Code-owned tools can reach external networks only as their own capabilities define. Two of them are dedicated web tools that fetch or search external content for the model. These are native `read` on an `http:` or `https:` locator, with its operator-declared adapter targets, under `native-file-tools`, and `web_search` through operator-configured engines, under `web-search`.

`tools.permissions` MUST authorize each call of these two tools before any request. They MUST receive no Stead tenant datastore context. Host `bash` executes with the network access of the Stead process under `bash-execution`. A query search that embeds its query sends it to the embedding provider of the operator under `search-embeddings`. A `web-search` engine can call a vendor MCP tool as its internal transport under `web-search`. That tool is never declared to the model and is not an MCP tool of `mcp-tools`.

#### Scenario: Conversation search over own chats

- **WHEN** the model runs a query search over `chat://`
- **THEN** it returns matches only from Chats that the owner of the Run owns

#### Scenario: Tool and UI search share one implementation

- **WHEN** a query search over `chat://` and the web chat search run the same query for the same user
- **THEN** the same underlying search service serves both

#### Scenario: No external network egress from tools

- **WHEN** the shipped code-owned toolset is enumerated
- **THEN** none is a dedicated web-fetch or web-search tool except native `read` on an `http:` or `https:` locator and `web_search`
- **AND** host `bash` keeps the network access of the process under `bash-execution`
- **AND** each of those two sends a request only after its `tools.permissions` decision allows the call
- **AND** beyond those two code-owned tools, the only external-tool exception is an operator-permitted MCP tool, which `tools.permissions` authorizes

#### Scenario: Explicit MCP tools are the only external-tool exception

- **WHEN** the shipped toolset is enumerated
- **THEN** external network tools are limited to explicitly configured operator MCP ids, or MCP ids from a successfully entered Workspace, that match the offered-tool list
- **AND** the code-owned native `read` and `web_search` tools are the other external network tools, when offered and authorized by `tools.permissions`
- **AND** no remote tool receives the trusted tenant datastore context of Stead

## ADDED Requirements

### Requirement: Search results keep the global execution envelope

A `search` result MUST keep the global execution envelope `status: "success" | "error"`. The system MUST NOT add a generic `partial` status. A successful pattern search can declare `complete: false` with bounded warnings. A later turn MUST replay that result as the live loop sent it, with `complete: false` in its payload, under `turn-replay`.

#### Scenario: Incomplete search stays incomplete after payload clearing

- **WHEN** a pattern search returns `status: "success"` with `complete: false`, and a later turn replays it
- **THEN** the replayed result carries `complete: false` as the live loop sent it
- **AND** no replay clears its payload or shows the call as complete

### Requirement: Retired content search tools keep their stored observations

The system MUST keep stored `grep`, `knowledge_search`, `search_conversations`, and `knowledge_read` inputs, results, and events without a live executor. It MUST NOT rehydrate, rename, or rewrite them. Their stored results MUST render and replay as they rendered live. A new attempt MUST NOT rebuild or execute such a tool from history, and no alias redirects it to `search`.

#### Scenario: A stored grep result replays as recorded

- **WHEN** a Chat holds a `grep` result stored before `grep` was deleted, and a later turn replays it
- **THEN** the replayed text equals the text that the live loop sent
- **AND** no executor for `grep` exists

#### Scenario: Removed reader is not recreated from history

- **WHEN** historical tool activity names the removed `knowledge_read` or `knowledge_search` id
- **THEN** a new attempt does not rebuild or execute it from that history
- **AND** the system applies no shim, alias, or redirect to `read` or `search`

### Requirement: Search declaration cutover drains prior Runs

Before a deployment replaces the declarations of `grep`, `knowledge_search`, `search_conversations`, or `search`, it MUST stop new Run acceptance. It MUST drain each accepted Run that a prior declaration binds. It MUST deploy matching API and worker binaries before it accepts Runs again. A rollback MUST drain the Runs that the newer declarations bind before it restores older binaries.

#### Scenario: Search declaration cutover drains prior Runs

- **WHEN** a deployment deletes `knowledge_search` and offers `search`
- **THEN** it stops new Run acceptance and drains the Runs that the prior declaration binds before it replaces API or worker binaries
- **AND** acceptance starts again only after each process that executes Runs exposes the matching declarations and executors

## REMOVED Requirements

### Requirement: Code-owned Knowledge tools use the attempt-local read-only loop

**Reason**: `knowledge_search` and `search_conversations` are deleted. Knowledge availability becomes a scope outcome of `search`, and the envelope, history, and cutover rules move to the requirements added above.

**Migration**: Use `search` with `kb://` or `chat://` scopes. See "Search results keep the global execution envelope", "Retired content search tools keep their stored observations", and "Search declaration cutover drains prior Runs".

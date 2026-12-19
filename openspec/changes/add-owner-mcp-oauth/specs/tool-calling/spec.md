## MODIFIED Requirements

### Requirement: Trusted in-Run tool additions are admitted and made unavailable with Workspace state

Stead MUST add tool declarations to the active attempt only for a trusted harness action that
enters a Workspace. Model output and an untrusted tool source MUST NOT add declarations directly.
Each addition MUST pass the same source admission, offer, safety-classification, and
schema-admission checks as the declarations that the attempt composes at its start. Each call MUST
pass the `tools.permissions` policy of the process that executes it. An admitted addition MUST
become callable from the next model step in that Run. Stead MUST update the model-facing
declaration map and the executable binding of the active attempt in place. Stead MUST NOT remove the
declaration key from that attempt during the Run. A Workspace exit, switch, or detach MUST make the
executor unavailable and MUST keep its declaration. Stead MUST refuse a later request for that id as
unavailable. It MUST record a non-fatal tool refusal, and it MUST NOT execute or substitute a
changed contract. An addition MUST NOT reset, increase, or bypass the configured tool-step cap.

A Workspace server can enter while the active attempt already declares the tools of an operator
server with a byte-equal id. Then the Workspace server MUST contribute no tools to that attempt. The
entry result MUST identify those tools as "shadows from the next Run". The operator declarations
MUST keep their executors for the rest of that attempt. The next attempt that composes the live
binding can be a retry of the same Run. From that attempt, the started Workspace server MUST shadow
the operator server under the same tool ids and exact-id permission groups. A Workspace entry with
`oauth` is the exception. It MUST NOT shadow an operator server, and "A binding is checked at each
use" in `mcp-oauth` states its reason. Such an entry whose id equals an operator server id in any ASCII
case MUST be unavailable with the reason `name_collision`, which replaces the case-only reason for it.

A Workspace server id can differ from an operator server id only by ASCII case. Then Stead MUST
report the Workspace server unavailable with the reason "case-only collision with an operator
server". It MUST contribute no tools, and the operator tools MUST stay as they are.

A Workspace server id can equal an owner-declared server id in any ASCII case. Then Stead MUST
report the Workspace server unavailable with the reason `name_collision`. It MUST contribute no
tools, and the declared tools MUST stay as they are. The operator can add a server whose id equals
a declared server id in any ASCII case. Then the declared server MUST be unavailable with the reason
`name_collision` at its next client start. The operator server MUST keep its tools.

A trusted Workspace action can add an id again that the active attempt already holds. Examples are
an exit and a new entry, or a switch between roots that define that id. Stead MUST bind the new
executor only when the new admitted declaration is identical to the kept declaration in memory.
Stead MUST persist nothing for that comparison. If the declarations differ, that id MUST have no
executor in this attempt. The entry result MUST then report it as "available from the next Run".
Stead MUST NOT replace or remove a declaration within the attempt.

Stead MUST find tool availability at runtime. It MUST NOT declare it as a restriction when it
schedules the Run. At the start of each attempt, the Run MUST compose the current Workspace tools
from the live binding. Each active step MUST use its current declarations in memory. Added
declarations MUST exist only in the memory of the active attempt. Stead MUST NOT persist them as a
Run record. A later attempt can be a retry of the same Run, for a Chat that stays entered. That
attempt MUST find the current Workspace declarations from the live binding at its start. It MUST
NOT depend on the state of an earlier attempt or Run.

#### Scenario: Workspace entry makes an admitted tool callable on the next step

- **WHEN** a trusted harness action enters a Workspace during a Run
- **AND** its MCP source supplies a declaration that passes the admission checks of attempt composition
- **THEN** Stead adds the declaration to the active tool set, and the model can call it from the next model step
- **AND** each call stays subject to the `tools.permissions` policy of the process that executes it
- **AND** the addition does not reset, increase, or bypass the configured tool-step cap

#### Scenario: Workspace exit or switch removes an added tool executor

- **WHEN** a Workspace exit, switch, or detach makes a declaration from the active Run unavailable
- **AND** the model later requests that id
- **THEN** the declaration stays in the tool set of the attempt with an unavailable executor
- **AND** Stead refuses the call as unavailable, and it does not execute or substitute a changed contract
- **AND** Stead records the refusal, and the refusal does not fail the Run

#### Scenario: Subsequent attempt composes active Workspace tools from its start

- **WHEN** a later attempt starts for a Chat that stays entered, and a Workspace MCP declaration is admitted now
- **AND** that attempt can be a retry of the same Run
- **THEN** the declaration is in the tool set of the attempt before the first model step
- **AND** the attempt finds it from the live Workspace binding, not from the state of an earlier Run

#### Scenario: Mid-Run Workspace shadowing is deferred

- **WHEN** a Workspace server enters with an id that is byte-equal to an operator server id
- **AND** the active attempt already declares the tools of that operator server
- **THEN** the Workspace server contributes no tools in that attempt, and the entry result reports "shadows from the next Run"
- **AND** the operator tools keep their executors
- **AND** the next attempt uses the started Workspace server under the same tool ids and exact-id permission groups
- **AND** that next attempt, also a retry of the same Run, does not refuse the operator tools as a collision

#### Scenario: ASCII-case-only Workspace server collision is unavailable

- **WHEN** a Workspace server enters with an id that differs from an operator server id only by ASCII case
- **THEN** Stead reports the Workspace server unavailable with the reason "case-only collision with an operator server"
- **AND** the Workspace server contributes no tools, and the operator tools stay as they are

#### Scenario: Re-adding a retained declaration requires an identical declaration

- **WHEN** a trusted Workspace action exits and enters again, or switches between roots
- **AND** the new source admits an id that the active attempt already holds
- **THEN** Stead binds the new executor only when the new declaration is identical to the kept declaration in memory
- **AND** if the declaration differs, that id has no executor in this attempt, and the entry result reports it as "available from the next Run"
- **AND** Stead does not replace or remove the kept declaration key

#### Scenario: A Workspace server cannot shadow an owner-declared server

- **WHEN** an owner declares `docs` and a Workspace server `Docs` enters
- **THEN** the Workspace server is unavailable with the reason `name_collision` and contributes no tools

#### Scenario: A Workspace entry with oauth does not shadow an operator server

- **WHEN** an operator server is named `docs` and a Workspace entry `docs` turns `oauth` on
- **THEN** the Workspace entry is unavailable with the reason `name_collision` and contributes no tools
- **AND** the operator tools of `docs` keep their executors and permission groups

#### Scenario: A Workspace entry with oauth that differs only by case

- **WHEN** an operator server is named `docs` and a Workspace entry `Docs` turns `oauth` on
- **THEN** the Workspace entry is unavailable with the reason `name_collision` and contributes no tools

### Requirement: Availability comparison retains only committed tool identities and states

Every Run whose attempt dispatches a model request MUST retain an
owner/chat-scoped comparison record consisting only of sorted exact tool ids
and each id's `available` or `unavailable` state, associated with that turn's
message/Run. The record MUST be written in the transaction that dispatches
the attempt's first model request, beside the availability reminder it
accounts for, and MUST stay whatever the Run's later outcome; a later retry of
the same Run that dispatches MUST advance it to that retry's observation in
its own dispatch transaction. It MUST contain
no schema, template, description, declaration/source hash, connection data, or
raw failure detail. This record MUST NOT be used for tool admission, execution,
or reconstructing historical tool definitions.

Every attempt that compares MUST read its own Run's stored record when an
earlier attempt of the Run dispatched, and otherwise the record of the most
recent prior dispatched Run within its disclosure epoch, whether that Run later
completed, failed, was cancelled, or expired. A Run counts as dispatched when
it has a stored record, which every dispatch transaction writes even when the
observed state is empty, or, for a Run that predates dispatch-time records,
when it completed; such a completed Run without a record is migrated
non-observation. No observation MUST remain distinct from an observed empty
record. An attempt that dispatches no model request MUST NOT establish or
replace that baseline. The runtime
catalog and safe current reasons MUST remain in memory; only actual persisted
reminder text can retain its rendered explanation.

One exception holds for an owner-scoped MCP server, as `mcp-tools` defines it. Such a server can be in the state `auth` with no committed tool id. Then the record MUST hold one server entry for it: the server id, the state `unavailable`, and the reason code. A server entry MUST NOT hold a tool id, a reason text, a URL, or login material. A change of the reason code, such as from `auth` to a connection failure after a login, MUST count as a change of state, so the next attempt discloses it. It leaves the record when a tool id of that server is committed, or when the server is no longer offered.

#### Scenario: Worker handoff preserves comparisons

- **WHEN** a retry starts in another worker process
- **THEN** it keeps the reminder its Run already stored and compares its fresh runtime state with the id/state record its Run already stored, or, when no attempt of the Run has dispatched, with the same persisted id/state record of the most recent prior Run that dispatched
- **AND** it does not need the previous worker's catalog or an in-memory cross-Run cache

#### Scenario: Existing state is unobserved

- **WHEN** no historical observation exists
- **THEN** the attempt follows initial availability disclosure semantics
- **AND** it does not treat missing observation as an empty historical catalog

#### Scenario: Historical tool catalog storage is removed

- **WHEN** the coordinated migration removes combined context snapshots
- **THEN** only actual observed id/state records are retained for comparison
- **AND** schemas, descriptions, declaration hashes, and raw manifest payloads are not retained through renamed fields

#### Scenario: A server that never connected has a server entry

- **WHEN** an owner-scoped server with `oauth` is in the state `auth` and no tool id of it was ever committed
- **THEN** the dispatch transaction stores one server entry for it with the state `unavailable`
- **AND** the entry holds no tool id, no URL, and no login material

### Requirement: Attempt availability is disclosed against the preceding dispatched turn

The worker MUST derive availability disclosure from its current attempt's admitted runtime state and a baseline minimal id/state record: the record its own Run already stored when an earlier attempt of the Run dispatched, and otherwise the record of the most recent prior dispatched Run. A Run counts as dispatched when it has a stored id/state record, which every dispatch transaction writes even when the observed state is empty, or, for a Run that predates dispatch-time records, when it completed. It MUST prepare canonical `tool-availability` context text for this attempt's model request and persist that text on the triggering user message in the transaction that dispatches the attempt's first model request, whatever the Run's later outcome. The persisted text MUST include the envelope, provenance, disclosure body, and closing delimiter and MUST be the sole replay authority. The metadata MUST retain ids, closed reason codes, and the Run/attempt id for machine behavior and provenance; it MUST NOT retain remote-authored text, URLs, raw errors, or prompt contents. Client-authored availability parts MUST be rejected or discarded under the `context-injection` boundary contract.

For a configured MCP source that is not ready on the executing worker, previously committed exact ids that still match the current offered-tool list MUST supplement availability-comparison input, even when the worker has never discovered that source. This MUST be a separate non-admissible state-only input, never a `TurnToolCandidate` or an input to schema/classification/catalog admission. They MUST carry only state and the current source's closed unavailable reason, never reconstructed declarations/classifications/executors, and MUST NOT make `tools.<id>` true. Removed/disallowed/unconfigured ids are absent; a ready source's complete fresh discovery is authoritative about removal. No never-observed wildcard tool id MUST be invented.

On the first turn of a model-facing availability disclosure epoch, the reminder MUST identify only eligible tools that are currently unavailable under the exact heading `Unavailable tools:`; callable tools are already advertised through the provider's native tool declarations on every request and MUST NOT be duplicated in an initial prose inventory. A fresh conversation MUST start the first disclosure epoch, and every published checkpoint message MUST start another under the rail epoch rule that `context-injection` states once. That epoch start stands even when the attempt it preceded later fails. On later turns within the epoch, the system MUST compare each id's `absent`, `available`, or `unavailable` state between the current attempt's runtime state and that baseline record in that epoch. Each changed id MUST appear in exactly one group: absent to available as Added tools, available or unavailable to absent as Removed tools, absent to unavailable as Unavailable tools, available to unavailable as Became unavailable, and unavailable to available as Now available. Empty groups MUST be omitted. `Added tools` MUST contain only tools callable in the current Run. If availability is unchanged, no availability reminder MUST be emitted, including while an outage persists.

When an eligible tool keeps the same id and remains available but its canonical declaration changes, the current attempt MUST advertise its fresh in-memory declaration through the provider's native tool contract. Declaration-only drift MUST NOT produce an availability reminder and MUST NOT be represented as a synthetic Removed-plus-Added transition.

The most recent prior dispatched Run MUST establish the comparison baseline, whether that Run later completed, failed, was cancelled, or expired. Its persisted reminder text remains model-visible until a context rewrite removes it. The id/state record MUST advance in the same transaction that persists the reminder it accounts for, including when the comparison emits no reminder. An attempt that dispatches no model request, including a superseded attempt, MUST persist no availability reminder and MUST NOT advance the baseline. A retry of a Run whose earlier attempt dispatched MUST keep the reminder already stored for that Run unchanged and in place and MUST use the id/state record already stored for that Run as its baseline, including after worker handoff, unless a checkpoint published since that record was stored started a new epoch, in which case it uses the new epoch's initial semantics. It MUST persist a new reminder, after the items already stored on the triggering user message, only when its current runtime state differs from that baseline, so `Added tools` lists only tools callable in the current attempt, and its dispatch transaction MUST advance the Run's id/state record to its own observation. A retry of a Run none of whose attempts dispatched compares with the most recent prior dispatched Run, unless a checkpoint published before the step started a new epoch, in which case it uses the new epoch's initial semantics. A stored reminder stays on the triggering user message when a checkpoint publishes before a retry's step, because that message sits after the checkpoint boundary.

When there is no observed baseline, including migrated non-observation, the attempt MUST use initial-baseline semantics. The dispatch transaction MUST store only its sorted exact ids and available/unavailable states; empty observed state is distinct from no observation.

The first turn that dispatches a model request at or after a newly published checkpoint message MUST use the same initial-baseline semantics as a fresh conversation and MUST NOT compare against a pre-checkpoint record: it MUST list currently unavailable eligible tools under `Unavailable tools:` and MUST emit no reminder when all eligible tools are available. Because a checkpoint message publishes before the model step it was published for, that step's own turn is already the first turn of the new epoch. This new disclosure epoch MUST NOT reset MCP clients, catalogs, reconnect backoff, attempt-local bindings, or other runtime or persisted state. A semantic checkpoint can retain prior tool outages, recoveries, or failures when they mattered to the conversation; those statements MUST be treated as historical context rather than current availability. The current request's provider-native declarations and current runtime availability reminder, when present, MUST establish current callability.

At authoring time, the reminder MUST instruct the model not to simulate removed or unavailable tools or invent their results. Tool ids and reason prose MUST be rendered only from validated ids and closed server-authored reason codes. Its persisted position relative to other context items MUST follow the `context-injection` capability's author-time order, and later replay MUST preserve that stored position without re-rendering or re-sorting it.

A server entry of the record MUST compare like a tool id. The reminder MUST name it under the heading of its group as the MCP server `<server id>` with its reason code, such as `auth`. When the tools of that server become known, the server entry MUST leave the record with no Removed tools line. Its tools MUST follow the usual groups. The reminder MUST NOT hold a login card, an authorization URL, a digest, or a link.

#### Scenario: Initial turn starts degraded

- **WHEN** the first turn has an eligible tool whose source is unavailable
- **THEN** a runtime availability reminder names the tool under `Unavailable tools:` in its shared author-time position before the user text

#### Scenario: Initial healthy turn uses native tool declarations

- **WHEN** every eligible tool is available on the chat's first turn
- **THEN** the provider's native tool declarations advertise the callable tools
- **AND** no runtime availability reminder duplicates them in prose

#### Scenario: Existing chat establishes its first observed baseline after migration

- **WHEN** the most recent prior dispatched Run has no observed availability record and the current turn has healthy eligible tools
- **THEN** the provider's native tool declarations advertise those tools
- **AND** no Added-tools reminder is fabricated from the migration sentinel
- **AND** the dispatch transaction stores the minimal observed id/state record

#### Scenario: Availability changes between turns

- **WHEN** the current attempt differs observably from the most recent prior dispatched Run's id/state record
- **THEN** the persisted reminder contains only the non-empty Added, Removed, Unavailable, Became unavailable, and Now available groups
- **AND** each changed id appears in exactly one group

#### Scenario: Newly eligible tool starts unavailable

- **WHEN** a tool was absent on the prior turn and is eligible but unavailable on the current turn
- **THEN** it appears under `Unavailable tools:` with a closed reason
- **AND** it does not appear under `Added tools:`

#### Scenario: Declaration-only drift uses the native contract

- **WHEN** an eligible tool remains available under the same id but its canonical declaration changes
- **THEN** the current attempt advertises its new in-memory declaration without persisting it
- **AND** no runtime availability reminder is emitted solely for that declaration change

#### Scenario: Failed prior attempt does not establish the baseline

- **WHEN** an attempt prepares an availability transition but fails before dispatching any model request
- **THEN** a retry compares against the id/state record its Run already stored, or, when no attempt of its Run dispatched, against the most recent prior dispatched Run's record, and a later turn compares against the most recent prior dispatched Run's record
- **AND** the failed attempt persists no availability reminder and advances no id/state record

#### Scenario: A failed Run that dispatched establishes the baseline

- **WHEN** a Run dispatches a reminder listing grep under `Became unavailable` and then fails
- **THEN** the reminder stays on the triggering user message beside the Run's id/state record, while the Run's own persisted output remains part of the record
- **AND** the next turn compares against that Run's record, so it emits no second `Became unavailable` for grep while grep stays unavailable
- **AND** it lists grep under `Now available` once grep recovers

#### Scenario: Unchanged outage emits no reminder

- **WHEN** an unavailable tool has not changed state since the prior turn
- **THEN** no runtime availability reminder is added solely because the outage persists

#### Scenario: Compaction starts a degraded disclosure epoch

- **WHEN** a checkpoint message publishes before a model step and that step's turn has an eligible unavailable tool
- **THEN** that turn uses fresh-conversation semantics and lists the tool under `Unavailable tools:`
- **AND** it does not emit a transition relative to the pre-checkpoint record
- **AND** a later unchanged turn does not repeat the reminder

#### Scenario: Compaction starts a healthy disclosure epoch

- **WHEN** a checkpoint message publishes before a model step and that step's turn has every eligible tool available
- **THEN** provider-native declarations advertise the callable tools
- **AND** no availability reminder or pre-checkpoint transition is emitted

#### Scenario: A failed attempt still starts the new epoch

- **WHEN** a checkpoint message publishes before a model step and that attempt later fails
- **THEN** the first turn that dispatches after the checkpoint uses fresh-conversation disclosure semantics, whether that is the failed attempt itself or a later turn
- **AND** no later turn compares against a pre-checkpoint record

#### Scenario: Compaction preserves relevant tool-failure history

- **WHEN** a semantic checkpoint mentions a prior tool outage, recovery, or failure that mattered to the conversation
- **THEN** that history remains available to the model
- **AND** the current request's native declarations and current availability reminder, when present, govern current callability

#### Scenario: Unchanged healthy state emits nothing

- **WHEN** every eligible tool is available and availability has not changed since the prior turn
- **THEN** no runtime availability reminder is added

#### Scenario: Model and tool availability change together

- **WHEN** a turn changes model and tool availability
- **THEN** both items are persisted in the order the `context-injection` capability specifies, ahead of the triggering user text within one user message

#### Scenario: Client attempts to forge availability metadata

- **WHEN** a client submits a message containing a tool-availability-shaped data part
- **THEN** the server rejects or discards it under the `context-injection` boundary contract
- **AND** only server-derived state can author the reminder

#### Scenario: Retry reaches a fresh worker while an MCP source is offline

- **WHEN** the most recent prior dispatched Run recorded an MCP id, no attempt of the current Run has dispatched, the new worker has no remembered inventory, and that source remains configured and offered but not ready
- **THEN** the id is an unavailable comparison record outside tool admission with its predicate false
- **AND** the notice reports unavailability rather than removal without reconstructing a tool definition

#### Scenario: Transient flap recovers between turns

- **WHEN** a tool disconnects and reconnects between two recorded turn observations with the same availability
- **THEN** no operational event reminder is emitted solely for the recovered transient flap

#### Scenario: Availability renderer changes

- **WHEN** a later release changes availability wording or reason labels and replays an existing disclosure
- **THEN** the existing disclosure uses its persisted complete text unchanged
- **AND** only newly authored disclosures use the new wording

#### Scenario: Failed attempt observes a temporary outage

- **WHEN** the most recent prior dispatched Run's record had grep available, attempt A of the current Run sees it unavailable, dispatches a reminder listing it under `Became unavailable`, and fails, and retry B sees grep available again
- **THEN** B keeps A's stored reminder unchanged and in place and compares its runtime state against the Run's stored record, so it appends one new reminder listing grep under `Now available` after the stored items
- **AND** B's native tool declarations advertise grep as callable, and B's dispatch transaction advances the Run's id/state record to B's observation
- **AND** the next turn compares with B's record and emits nothing for grep while grep stays available
- **AND** had A dispatched no request, B would compare with the previous dispatched Run's record and emit nothing for grep

#### Scenario: Baseline publication is atomic and fenced

- **WHEN** an attempt dispatches its first model request
- **THEN** its exact reminder text and minimal id/state record commit atomically in that attempt-fenced dispatch transaction
- **AND** stale or superseded attempts, and attempts that never dispatch, cannot publish competing records

#### Scenario: A server that needs a login is disclosed by name

- **WHEN** the first turn has an owner-scoped server `docs` in the state `auth` and no tool id of `docs` was ever committed
- **THEN** the reminder names the MCP server `docs` under `Unavailable tools:` with the reason `auth`
- **AND** it holds no URL, digest, or link

#### Scenario: A server entry gives way to its tools

- **WHEN** a server entry of `docs` is in the baseline record and the server connects with two tools
- **THEN** the reminder lists the two tools under `Added tools:`
- **AND** it holds no Removed tools line for the server entry

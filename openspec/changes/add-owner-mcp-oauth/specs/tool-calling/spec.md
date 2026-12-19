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

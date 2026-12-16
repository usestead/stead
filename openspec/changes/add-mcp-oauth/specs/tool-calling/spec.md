# Spec Delta

## MODIFIED Requirements

### Requirement: Trusted in-Run tool additions are admitted and made unavailable with Workspace state

Only a trusted harness action entering a Workspace SHALL add tool declarations to the active
attempt; model output or an untrusted tool source SHALL NOT add declarations directly. Each
addition SHALL pass the same source admission, offer, safety-classification, and
schema-admission checks as declarations composed at attempt start, and each invocation SHALL
independently pass the executing process's `tools.permissions` policy. An admitted addition SHALL
become callable beginning with the next model step in that Run. The active attempt's model-facing
declaration map and executable binding SHALL be updated in place. The declaration key SHALL never
be removed from that attempt during the Run. A Workspace exit, switch, or detach SHALL make the
corresponding executor unavailable while retaining its declaration; a later request for that id
SHALL be refused as unavailable, recorded as a non-fatal tool refusal, and SHALL NOT execute or
substitute a changed contract. Adding tools SHALL NOT reset, increase, or bypass the configured
tool-step cap.

If an entering Workspace server's id is byte-equal to an operator server id whose tools are already
declared in the active attempt, the Workspace server SHALL contribute no tools to that attempt. The
entry result SHALL identify those tools as "shadows from the next Run"; the operator declarations
SHALL retain their executors for the rest of that attempt. From the next attempt that composes the
live binding, including a retry attempt of the same Run, the started Workspace server SHALL shadow
the operator server under the same tool ids and exact-id permission groups.

If a Workspace server's id differs from an operator server id only by ASCII case, the Workspace
server SHALL be reported unavailable with reason "case-only collision with an operator server",
SHALL contribute no tools, and SHALL leave the operator tools unaffected.

If a Workspace server's id equals an owner-declared server id in any ASCII case, the Workspace server
SHALL be reported unavailable with the reason `name_collision`, SHALL contribute no tools, and SHALL
leave the declared tools unaffected. If the operator adds a server whose id equals a declared server id
in any ASCII case, the declared server SHALL be unavailable with the reason `name_collision` at its next
client start, and the operator server SHALL keep its tools.

When a trusted Workspace action re-adds an id already present in the active attempt, including after
exit then re-entry or a switch between roots defining that id, the new executor SHALL be bound only
when the newly admitted declaration is identical to the retained declaration as compared in memory;
nothing SHALL be persisted for that comparison. If the declarations differ, that id SHALL have no
executor in this attempt and the entry result SHALL report it as "available from the next Run".
Declarations SHALL never be replaced or removed within the attempt.

Tool availability SHALL be resolved at runtime rather than declared as a scheduling-time
restriction. At the start of each attempt, the Run SHALL compose current Workspace tools from the
live binding, and each active step SHALL use its current in-memory declarations. Added declarations
SHALL exist only in the active attempt's memory; nothing about them SHALL be persisted as a Run
record. A subsequent attempt for a Chat that remains entered, including a retry of the same Run,
SHALL resolve current Workspace declarations from the live binding at its start, independent of
prior attempt or Run state.

#### Scenario: Workspace entry makes an admitted tool callable on the next step

- **WHEN** a trusted harness action enters a Workspace during a Run and its MCP source supplies a declaration that passes the same admission checks used at attempt composition
- **THEN** the declaration is added to the active tool set and can be called beginning with the next model step
- **AND** calls remain subject to the executing process's `tools.permissions` policy
- **AND** the addition does not reset, increase, or bypass the configured tool-step cap

#### Scenario: Workspace exit or switch removes an added tool executor

- **WHEN** a Workspace exit, switch, or detach makes an MCP declaration that was added during the active Run unavailable and the model later requests that id
- **THEN** the declaration remains in the attempt-local tool set with an unavailable executor, and the call is refused as unavailable without executing or substituting a changed contract
- **AND** the refusal is recorded and non-fatal to the Run

#### Scenario: Subsequent attempt composes active Workspace tools from its start

- **WHEN** a subsequent attempt starts for a Chat that remains entered, including a retry of the same
  Run, and a Workspace MCP declaration is currently admitted
- **THEN** the declaration is in the attempt's tool set before the first model step
- **AND** the attempt resolves it from the live Workspace binding rather than from prior Run state

#### Scenario: Mid-Run Workspace shadowing is deferred

- **WHEN** an entering Workspace server's id is byte-equal to an operator server id whose tools are already declared in the active attempt
- **THEN** the Workspace server contributes no tools in that attempt, the entry result reports "shadows from the next Run", and the operator tools keep their executors
- **AND** the next attempt, including a retry of the same Run, uses the started Workspace server under the same tool ids and exact-id permission groups without collision-refusing the operator tools

#### Scenario: ASCII-case-only Workspace server collision is unavailable

- **WHEN** an entering Workspace server's id differs from an operator server id only by ASCII case
- **THEN** the Workspace server is reported unavailable with reason "case-only collision with an operator server", contributes no tools, and leaves the operator tools unaffected

#### Scenario: Re-adding a retained declaration requires an identical declaration

- **WHEN** a trusted Workspace action exits and re-enters, or switches between roots, and the new source admits an id already present in the active attempt
- **THEN** the new executor is bound only when the newly admitted declaration is identical to the retained declaration as compared in memory
- **AND** if the declaration differs, that id has no executor in this attempt and the entry result reports it as "available from the next Run"
- **AND** the retained declaration key is neither replaced nor removed

#### Scenario: A Workspace server cannot shadow an owner-declared server

- **WHEN** an owner declares `docs` and a Workspace server `Docs` enters
- **THEN** the Workspace server is unavailable with the reason `name_collision` and contributes no tools

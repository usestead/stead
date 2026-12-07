## MODIFIED Requirements

### Requirement: Prompt imports cover every native read scheme

An owner-prompt marker for a reachable native `read` scheme MUST get an imported, denied, failed, or omitted outcome, except the exclusions below. A scheme without a probe or availability rule MUST import through one direct `read`, with no probe. Unsupported schemes MUST remain prose, with no read, audit event, or owner chip.

`artifact://`, `job://`, and `chat://` markers MUST remain prose without a read, audit event, or owner chip. Chat reads MUST require an explicit tool call in this change. The other exclusions name current-Chat artifacts and background jobs.

#### Scenario: A marker for each read scheme gets an outcome

- **WHEN** the Run can reach every accepted native scheme except `artifact://`, `job://`, and `chat://`
- **AND** a prompt contains one valid marker for each remaining scheme
- **THEN** the system attempts each target through `read`
- **AND** the owner chip shows each target as imported, denied, failed, or omitted

#### Scenario: A scheme that read does not accept stays prose

- **WHEN** a prompt contains `@foo://host/doc.md`, and native `read` does not accept the `foo` scheme
- **THEN** the marker stays prose
- **AND** the system records no read, audit event, or owner chip entry

#### Scenario: A scheme without a reachable source stays prose

- **WHEN** the configuration has no `ssh` section and a prompt contains `@ssh://box/etc/hostname`
- **THEN** the marker stays prose
- **AND** the system records no read and no audit event

#### Scenario: An artifact marker stays prose

- **WHEN** a prompt contains `@artifact://search-7` and the Chat has that artifact
- **THEN** the marker stays prose
- **AND** the system records no read, audit event, or owner chip entry

#### Scenario: A job marker stays prose

- **WHEN** a prompt contains `@job://bash-4/stdout` and the Chat has that job
- **THEN** the marker stays prose
- **AND** the system records no read, audit event, or owner chip entry

#### Scenario: A Chat marker stays prose

- **WHEN** a prompt contains a valid `@chat://<id>/<messageSeq>` marker naming an owned Chat
- **THEN** the marker stays prose
- **AND** the system records no read, audit event, or owner chip entry

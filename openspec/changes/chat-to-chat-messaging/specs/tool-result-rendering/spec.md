## MODIFIED Requirements

### Requirement: A write renders one status line

A `write` text for a file locator or a Knowledge locator MUST be `created <locator>` or `replaced <locator>`. When the result carries `lineCount`, the line continues with `(<lineCount> lines)` after one space. A `write` text for a Chat locator MUST be `sent <locator> (<delivery>)`. Only attribution lines can follow. The text MUST NOT render `content`, even when a stored part carries it.

#### Scenario: A created file reports its size

- **WHEN** the model writes a 216-line file to `new.ts`
- **THEN** the result is `created new.ts (216 lines)`

#### Scenario: A stored write with content renders status only

- **WHEN** a write part stored with `content` renders
- **THEN** the text is `created <locator>` or `replaced <locator>` with no content lines

#### Scenario: A Chat write reports its delivery

- **WHEN** the model writes to `chat://<uuid>`, and the message starts a Run
- **THEN** the result is `sent chat://<uuid> (started)`

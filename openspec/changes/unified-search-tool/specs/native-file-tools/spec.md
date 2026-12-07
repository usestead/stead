## MODIFIED Requirements

### Requirement: A selector list names one unit

Each member of a comma list MUST carry its own unit letter or no letter. A bare member and an `L` member both name lines, so one list MUST accept both. A list that names two units MUST fail with `invalid_selector`. Chat locators are the exceptions, under conversation-reads. On a Chat collection locator, one `D` member can join bare members, which page the rows of that date listing. On a Chat index locator, one `D` member can join `M` members. A reserved letter in any other list MUST fail the list.

#### Scenario: Bare and lettered members combine

- **WHEN** the model reads `notes.md:L5-16,L960-973` and `notes.md:5-16,L960-973` of one file
- **THEN** both reads return the same ranges with the same metadata

#### Scenario: A second unit fails the list

- **WHEN** the model reads `notes.md:L5,P2`
- **THEN** the tool returns `invalid_selector` and reads no line

#### Scenario: A date listing takes row members

- **WHEN** the model reads `chat://:D2026-09,21-40`
- **THEN** the read returns rows 21 to 40 of the September 2026 date listing

### Requirement: Unit letters are reserved

The grammar MUST reserve `L` for lines, `P` for pages, `M` for messages, and `D` for dates, in either case. Only a Chat message index accepts `M`, and only a Chat collection or Chat index locator accepts `D`, under conversation-reads. No source accepts `P`.

Every non-Chat source MUST refuse an `M`, `P`, or `D` member with `invalid_selector` after any literal-path probe. Remote SSH and Machine reads MUST also refuse those reserved units. An unknown letter MUST stay outside the grammar.

#### Scenario: A reserved unit fails on a text file

- **WHEN** the model reads `/tmp/notes.md:P3`, `/tmp/notes.md:-M2`, or `/tmp/notes.md:D2026-09` and no file has that literal name
- **THEN** the tool returns `invalid_selector` with the shared refusal message

#### Scenario: A reserved unit is a selector on a remote path

- **WHEN** the model reads `ssh://box/notes:M2`
- **THEN** the tool returns `invalid_selector` and opens no file named `notes:M2`
- **AND** `ssh://box/notes%3AM2` reads the file named `notes:M2`

#### Scenario: A letter outside the reserved set stays on the path

- **WHEN** the model reads `ssh://box/notes:X5`
- **THEN** the read opens the file named `notes:X5`, because `X5` is not a selector shape there

#### Scenario: A literal file name wins over a reserved unit

- **WHEN** a host file named `/tmp/notes:P3` exists and the model reads `/tmp/notes:P3`
- **THEN** the read returns that file

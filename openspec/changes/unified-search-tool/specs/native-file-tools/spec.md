## MODIFIED Requirements

### Requirement: Line members can name the L unit

A line member MUST accept the unit letter `L`, in upper or lower case, before its first number.
Thus `L5`, `L5-10`, `L5+10`, `L5-`, and `-L5` MUST select the same lines as `5`, `5-10`, `5+10`,
`5-`, and `-5`. When the first number of a range carries the letter, the second number can also
carry it, as in `L5-L10`. The letter MUST NOT appear in any other position. A member without a
letter MUST mean lines.

#### Scenario: Every line spelling reads the same lines

- **WHEN** the model reads `notes.md:L5-10`, `notes.md:5-10`, `notes.md:l5-L10`, and `notes.md:L5+6` of one file
- **THEN** each read returns lines 5 through 10 with the same context lines and range metadata

#### Scenario: The other forms take the letter

- **WHEN** the model reads `:L5-`, `:-L5`, `:raw:L4-5`, `:L4-5:raw`, and `:outline:L5-40` of a Markdown file
- **THEN** each read equals the read of the same form without the letter

#### Scenario: Every text source accepts the letter

- **WHEN** the model reads `kb://<id>/a.md:L5-10`, `ssh://box/etc/os-release:L2-3`, `https://example.test/guide:L10-20`, `artifact://search-1:L5-7`, and `job://bash-4/stdout:-L50`
- **THEN** each read selects the same lines as the same form without the letter

#### Scenario: A literal file name wins over the letter

- **WHEN** a host file named `/tmp/notes:L5` exists and the model reads `/tmp/notes:L5`
- **THEN** the read returns that file, not line 5 of `/tmp/notes`

#### Scenario: A letter in another position is outside the grammar

- **WHEN** the model reads `kb://<id>/notes.md:L5+L10` or `kb://<id>/notes.md:5-L10`
- **THEN** the tool returns `invalid_selector` with the shared refusal message

### Requirement: Stead writes every selector in the canonical spelling

Each selector that Stead prints, stores in a new result, or writes as a read argument MUST use the
canonical spelling. A line member MUST carry an upper-case `L`, as in `L5`, `L5-10`, `L5+10`,
`L5-`, and `-L5`. Each list member MUST carry its letter, as in `L5-16,L960-973`. A raw range MUST
be `raw:L4-5`, and an outline scope MUST be `outline:L5-40`. Stead MUST NOT rewrite text that the
owner wrote. A message that quotes a selector from the model MUST quote it as written.

#### Scenario: A read argument that Stead writes is canonical

- **WHEN** Stead reads the first page of a Knowledge instruction file
- **THEN** the read argument ends in `:raw:L1-2000`

#### Scenario: A stored bare range stays valid

- **WHEN** a stored search passage carries the locator `notes.md:5-10` and the model reads that locator
- **THEN** the read returns lines 5 through 10
- **AND** the stored locator is not rewritten, and its replay renders the file line `notes.md`

### Requirement: A selector list names one unit

Each member of a comma list MUST carry its own unit letter or no letter. A bare member and an `L` member both name lines, so one list MUST accept both. A list that names two units MUST fail with `invalid_selector`. A Chat collection locator is the one exception: one `D` member can join bare members, which page the rows of that date listing, under conversation-reads. A reserved letter in any other list MUST fail the list.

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

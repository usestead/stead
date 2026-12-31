## MODIFIED Requirements

### Requirement: Chat collection reads use owner-scoped shared rows

`read("chat://")` MUST list non-archived owned Chats, including the current Chat and untitled Chats. It MUST omit a subagent, as `subagents` defines, also when that is the current Chat. Each row MUST use the shared Chat row. The listing MUST order pinned Chats by owner pin rank, then other Chats by descending activity, with Chat-id ties. It MUST return at most 20 rows by default. Single line-index selectors MUST page that order. Omitted rows MUST have a readable continuation.

#### Scenario: Collection includes untitled and current Chats

- **WHEN** the owner has an untitled Chat, the current Chat, and an archived Chat
- **THEN** the collection includes the first two and omits the archived Chat
- **AND** an untitled row has an explicit untitled label

#### Scenario: Collection cannot reveal foreign Chats

- **WHEN** another owner has a recent pinned Chat
- **THEN** the collection omits its title, locator, Workspace, status, and excerpts

#### Scenario: Collection rows are untrusted history

- **WHEN** a collection row contains an instruction-shaped title or excerpt
- **THEN** the result carries the closed untrusted-history notice within its rendered bound
- **AND** row text gains no instruction authority

#### Scenario: A collection page advances

- **WHEN** more rows fit the requested order than one bounded page
- **THEN** the result ends at a whole row and provides the next collection locator

#### Scenario: A subagent is omitted

- **WHEN** a Run creates a subagent, and the model then reads `chat://`
- **THEN** the collection and its total omit the subagent

### Requirement: A date listing names the Chats active in its window

`read("chat://:D…")` MUST list each owned Chat that has an eligible message with a timestamp in the window. It MUST omit a subagent, as `subagents` defines. A row MUST carry the shared Chat row, the first and last in-range message locators, and the count of in-range eligible messages. Rows MUST follow the last in-range activity, newest first, then the Chat identifier. Creation or title-change times MUST NOT qualify a Chat.

#### Scenario: Recap of a day yields pointers, then reads

- **WHEN** the model reads the date listing of one day in which the owner had eligible activity in three Chats
- **THEN** the result contains three rows with titles, in-range counts, and first and last in-range locators
- **AND** read accepts each first locator directly

#### Scenario: Activity is qualified by eligible messages only

- **WHEN** a Chat inside the window contains only system, tool, or retryable assistant rows
- **THEN** it is not listed and contributes no count

#### Scenario: Chat metadata time does not qualify activity

- **WHEN** a Chat was created or renamed inside the window but every eligible message falls outside it
- **THEN** it is not listed

#### Scenario: A busy day with subagents

- **WHEN** a Chat created eight subagents on one day, and the model reads the date listing of that day
- **THEN** the listing has a row for that Chat and none for its subagents

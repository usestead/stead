## MODIFIED Requirements

### Requirement: Eligibility excludes the current chat, archived chats, and untitled chats

The digest SHALL exclude the chat it is rendered into, SHALL exclude archived chats, SHALL exclude subagents as `subagents` defines them, and SHALL omit any chat with no title. A chat's title SHALL be the eligibility gate: because titles are generated asynchronously, a chat becomes eligible when its title exists and not before, which yields exactly one first appearance per chat. An untitled chat SHALL NOT be rendered under a placeholder label.

Pinned entries SHALL be drawn only from pins whose item type is `chat`; pins targeting other item kinds SHALL be ignored.

#### Scenario: A newly created chat is not yet titled

- **WHEN** the digest is resolved while the owner has a very recent chat whose title has not yet been generated
- **THEN** that chat is absent from the digest
- **AND** no placeholder title is rendered for it

#### Scenario: Archived chats are withheld

- **WHEN** an owner has archived a chat that would otherwise fall within the recency cap
- **THEN** that chat is absent from the digest
- **AND** the recent list backfills with the next eligible unarchived chat

#### Scenario: The current chat never lists itself

- **WHEN** a chat's digest is rendered at any point in that chat's life, including after it has a title
- **THEN** the chat itself is absent from its own digest
- **AND** its own first user message never appears in its own system prompt

#### Scenario: A pinned project is not a pinned chat

- **WHEN** the owner has pinned a project as well as chats
- **THEN** only pinned chats appear in the pinned list
- **AND** the pinned project contributes no entry

#### Scenario: An ineligible pinned chat is absent from the pinned denominator

- **WHEN** an owner has 12 pinned chats, of which one is archived, one has no title, and one is the chat being rendered
- **THEN** the rendered pinned ratio counts 9, not 12
- **AND** the same exclusions that removed those three from the list removed them from the count, so the ratio never names a pinned chat the digest could not have shown

#### Scenario: Subagents are withheld

- **WHEN** a chat created eight subagents, and the digest of another chat is resolved
- **THEN** no subagent is in the digest or in its counts

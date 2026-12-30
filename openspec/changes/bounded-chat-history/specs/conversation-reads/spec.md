# Spec Delta

## MODIFIED Requirements

### Requirement: Public message locators use immutable Chat-local sequence

Each committed message MUST have an immutable positive safe-integer sequence that is local to its Chat. The first value MUST be 1. Later commits MUST allocate consecutive values in insertion order. Checkpoints and digest-only host messages MUST consume sequence values. An insert that is rolled back or collides MUST consume none.

The datastore MUST enforce that `(chat_id, seq)` is unique. The product MUST NOT delete or reorder individual message rows. The deletion of a whole Chat MUST remove the namespace through its cascade. An in-place assistant retry MUST keep its sequence. A fork MUST allocate a new namespace from 1 in copied order. A sequence MUST NOT imply time, lineage, order across Chats, or authority.

A message locator MUST be `chat://<chatId>/<messageSeq>`. Search MUST append a canonical `L` selector for a message-local line window. It MUST NOT expose these items as locator fields: internal message UUIDs, part identities, hashes, projection identities, versions, scores, or owner identity.

Owner history and public shared DTOs MUST use this same sequence. Public pagination MUST use Chat-local `beforeSeq` cursors. Owner history MUST use the opaque cursor of `owner-chat-history`. That cursor MUST follow the same sequence order. Public pagination MUST keep its text-only allowlist, visibility check, no-store behavior, and empty-identity RLS path. Its policy and serialization MUST exclude checkpoints and MUST NOT renumber messages.

Queue parsing MUST validate each triggering sequence as a positive safe integer before history access. It MUST reject zero, negative, fractional, non-finite, and unsafe values.

Navigation MUST identify the nearest eligible previous and next messages under owner scope. The reader MUST skip ineligible rows and MUST NOT guess with arithmetic. Checkpoints and digest-only host messages MUST remain unaddressable.

#### Scenario: Two Chats start independent namespaces

- **WHEN** messages are appended to two new Chats
- **THEN** each Chat allocates its own sequence from 1, and the sequence increases in committed insertion order
- **AND** no sequence value in one Chat changes allocation in the other

#### Scenario: Concurrent inserts remain dense and unique

- **WHEN** ordinary runtime writers race to append messages to the same Chat
- **THEN** the committed rows receive different consecutive Chat-local sequences
- **AND** the collision path exposes no duplicate and consumes no uncommitted gap

#### Scenario: Search result is directly readable

- **WHEN** model-facing lexical search returns a passage from the canonical text
- **THEN** it identifies the Chat, the Chat-local message sequence, and the canonical message locator with its line selector
- **AND** that locator is a valid `read.path` without a part ID, message UUID, prior global sequence, hash, version, or range discriminator

#### Scenario: Public shared history uses the same local cursor

- **WHEN** an anonymous reader paginates a public Chat with `beforeSeq`
- **THEN** message DTOs and cursors use the one-based local sequence of that Chat
- **AND** the public path exposes no private Chat, owner-only target mode, reasoning, tool part, or owner identity
- **AND** no `checkpoint` row appears in the page, because the public read policy and pagination both exclude that role

#### Scenario: An anonymous reader of a compacted public Chat sees no checkpoint row

- **WHEN** an anonymous or non-owner reader paginates a public Chat with a checkpoint row
- **THEN** the returned rows and cursors contain no checkpoint
- **AND** the cursor skips that consumed sequence and does not renumber

#### Scenario: Invalid queued sequence fails before history access

- **WHEN** a durable Run job carries a zero, negative, fractional, non-finite, or unsafe `userMessage.seq`
- **THEN** queue parsing rejects the job before Run execution reads Chat history or checkpoint state
- **AND** the invalid value is not coerced into a local message locator

#### Scenario: Ineligible adjacent rows do not redefine evidence navigation

- **WHEN** an unreadable message row has the sequence immediately before or after a readable source
- **THEN** the previous and next navigation identifies the nearest eligible source under the current owner scope
- **AND** the caller does not infer readability from `messageSeq - 1` or `messageSeq + 1`

#### Scenario: A checkpoint row is addressable to nobody

- **WHEN** a locator names the Chat-local sequence of a committed `checkpoint` row
- **THEN** the reader returns `not_found`
- **AND** adjacent navigation skips that sequence as it skips a system or tool row, while the sequence stays consumed

#### Scenario: Retry retains its message sequence

- **WHEN** the existing retry path replaces the content of an eligible assistant row in place
- **THEN** that row keeps its original Chat-local sequence
- **AND** no later message is renumbered

#### Scenario: Fork starts an independent namespace

- **WHEN** an owner forks a source Chat prefix into a different Chat
- **THEN** copied messages receive sequences `1..N` in the same relative order inside the fork
- **AND** selectors of the source Chat are not portable to the fork by sequence alone

#### Scenario: Whole-Chat deletion removes the namespace

- **WHEN** an owner deletes a Chat
- **THEN** the existing cascade removes all its messages and their sequence namespace together
- **AND** no product operation deletes one middle message or renumbers the messages that remain

### Requirement: Owner-facing message links use the Chat-local sequence locator

The owner interface MUST use `/chat/<chatId>#msg-<messageSeq>` for a message target. An initial load with a hash target MUST use a strict positive safe-integer `targetSeq` on the owner history API. `targetSeq` and the `before` cursor MUST be mutually exclusive. The API MUST reject malformed, zero, negative, fractional, unsafe, or unknown query values before repository access.

The server MUST verify the exact target under the current owner scope. It MUST then return the ordinary bounded history page that ends at that target. Missing and foreign targets MUST share one closed not-found path. A target beyond the ordinary initial page MUST remain reachable.

Rendered messages MUST expose stable `msg-<messageSeq>` anchors without internal UUIDs or former database-wide sequences. This change MUST NOT add a copy-link control. A URL MUST remain navigation, not authority to read a Chat. The cache identity of target mode MUST remain separate from the identity of the newest window.

#### Scenario: Copied owner link reaches its Chat-local message

- **WHEN** an owner opens a copied canonical link to an eligible message outside the initially loaded page
- **THEN** `targetSeq` returns the owner-authorized history page that ends at that exact Chat-local sequence, and the Chat scrolls to `msg-<messageSeq>`
- **AND** the visible target is the same message that `read` addresses

#### Scenario: Target and ordinary cursor cannot mix

- **WHEN** one owner history request supplies both `targetSeq` and `before`
- **THEN** strict query validation rejects it before it reads message history
- **AND** no ambiguous pagination mode reaches the repository

#### Scenario: Invalid target sequence fails before lookup

- **WHEN** `targetSeq` is fractional, zero, negative, unsafe, malformed, or accompanied by an unknown query property
- **THEN** strict query validation rejects the request before repository access
- **AND** the failure is different from the closed not-found response for a valid inaccessible target

#### Scenario: Target window does not alias newest-window cache

- **WHEN** an owner enters a deep link after the ordinary newest history was cached
- **THEN** target-mode state uses a separate cache identity whose page zero ends at the target
- **AND** a cleared hash restores the ordinary newest-window query and does not merge the two page orders

#### Scenario: Foreign target is not disclosed

- **WHEN** a signed-in owner opens a well-formed target that exists only in a Chat of another owner
- **THEN** the owner surface follows its ordinary not-found behavior
- **AND** no foreign message metadata or content enters the response

#### Scenario: Small target value is scoped by Chat

- **WHEN** two Chats both contain `messageSeq: 3`
- **THEN** each URL and target request resolves sequence 3 only inside its named Chat
- **AND** neither locator implies identity or authority across Chats

#### Scenario: A target larger than a page shows its end

- **WHEN** the target message is larger than the page budget
- **THEN** the page has the newest fragment of that message, and the Chat scrolls to `msg-<messageSeq>`

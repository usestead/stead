# Spec Delta

## MODIFIED Requirements

### Requirement: Owner-facing message links use the Chat-local sequence locator

The owner interface MUST use `/chat/<chatId>#msg-<messageSeq>` for a message target. An initial load with a hash target MUST use a strict positive safe-integer `targetSeq` on the owner history API. `targetSeq` and `beforeSeq` MUST be mutually exclusive. The API MUST reject malformed, zero, negative, fractional, unsafe, or unknown query values before repository access.

The server MUST verify the exact target under the current owner scope. It MUST then return the ordinary byte-bounded history page that ends at that target. Missing and foreign targets MUST share one closed not-found path. A target beyond the ordinary initial page MUST remain reachable.

Rendered messages MUST expose stable `msg-<messageSeq>` anchors without internal UUIDs or former database-wide sequences. This change MUST NOT add a copy-link control. A URL MUST remain navigation, not authority to read a Chat. The cache identity of target mode MUST remain separate from the identity of the newest window.

#### Scenario: Copied owner link reaches its Chat-local message

- **WHEN** an owner opens a copied canonical link to an eligible message outside the initially loaded page
- **THEN** `targetSeq` returns the owner-authorized history page that ends at that exact Chat-local sequence, and the Chat scrolls to `msg-<messageSeq>`
- **AND** the visible target is the same message that `read` addresses

#### Scenario: Target and ordinary cursor cannot mix

- **WHEN** one owner history request supplies both `targetSeq` and `beforeSeq`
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

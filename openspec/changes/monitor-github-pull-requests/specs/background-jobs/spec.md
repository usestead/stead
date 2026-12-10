# Spec Delta

## MODIFIED Requirements

### Requirement: A host message carries notices when no owner message exists

A host message is a stored message with the wire role `user`, no sender, and no text part. Its
only parts are context items. The system
MUST store a host message when notices are delivered and no owner message carries them. It MUST
also store one when a compaction continues a Run with no message item. A monitor access message starts no Run. The history read MUST mark a host message. A host
message MUST NOT give a Chat its title, and it MUST NOT be the list preview of a Chat.

#### Scenario: A host message in the history

- **WHEN** the owner loads a Chat in which a notice started a Run
- **THEN** the history holds a message that is marked as a host message, before the reply to it

#### Scenario: A host message is not search evidence

- **WHEN** a job output holds the word `kestrel`, and the owner searches the conversations for it
- **THEN** no result cites the host message, because it has no text part

#### Scenario: A monitor access message starts no Run

- **WHEN** a pull request monitor loses access and Stead stores its host message
- **THEN** the history marks it as a host message, and no Run starts for it

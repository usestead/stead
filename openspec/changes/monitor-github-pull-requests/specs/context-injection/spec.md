# Spec Delta

## ADDED Requirements

### Requirement: A monitor access item has a Run-less carrier

The `monitor` producer MUST also author an `access` item for a lost or restored source. Stead MUST store it alone in a host message. That carrier MUST follow every rule for digest-only carriers in `turn-actions` and `conversation-reads`. It MUST NOT start a Run. Stead MUST store it only while the Chat has no live Run. A change during a live Run MUST wait for that Run to end.

#### Scenario: An access message is not a later turn

- **WHEN** a turn Run fails and a pull request monitor then stores a lost-access carrier
- **THEN** no Run starts for the carrier
- **AND** an otherwise eligible Continue or Regenerate remains admitted for that turn

#### Scenario: An access change waits for the live Run

- **WHEN** a pull request monitor loses access while a Run of its Chat is `running_model`
- **THEN** Stead stores the access carrier after that Run ends, not inside its turn

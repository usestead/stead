## MODIFIED Requirements

### Requirement: The owner-accepted mode comes from Runs that the owner started

An owner send, an owner follow-up, and an owner `/compact` each set the owner-accepted mode of a Chat. It is the permission mode of the latest Run that one of them started. A Run that a host message started MUST NOT change the owner-accepted mode. A Chat with no such Run has no owner-accepted mode, unless it is a subagent. The owner-accepted mode of a subagent with no such Run is the permission mode of the Run that created it.

#### Scenario: A message-started Run does not change the owner-accepted mode

- **WHEN** the owner sends with `bypass` in Chat B, and a Chat-to-Chat message then starts a `default` Run there
- **THEN** the owner-accepted mode of Chat B stays `bypass`

#### Scenario: A compact sets the owner-accepted mode

- **WHEN** the owner sends with `default` in Chat B, and then sends `/compact` with `bypass` while Chat B has no live Run
- **THEN** the owner-accepted mode of Chat B is `bypass`

#### Scenario: A subagent takes the mode of the Run that created it

- **WHEN** a `default` Run creates a subagent, and the owner has sent nothing there
- **THEN** the owner-accepted mode of the subagent is `default`

### Requirement: A Chat without an owner-accepted mode gets no Chat-to-Chat message

`write` MUST refuse with `unavailable` when the recipient Chat has no owner-accepted mode. The refusal MUST tell the model that the owner must first send a message in that Chat. The refused call MUST have no effect.

#### Scenario: A new fork is refused

- **WHEN** the owner forks a Chat, and a Run then calls `write` with the locator of the fork
- **THEN** the call returns `unavailable`
- **AND** the fork gets no Chat-to-Chat message and no Run

#### Scenario: A send by the owner opens the Chat

- **WHEN** the owner sends one message in that fork, and a Run then calls `write` with its locator
- **THEN** the call succeeds

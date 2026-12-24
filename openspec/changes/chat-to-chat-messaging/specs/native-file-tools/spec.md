## MODIFIED Requirements

### Requirement: Chat locators route to the owner datastore before Machine resolution

Native `read` MUST accept `chat://`, `chat://<uuid>`, and `chat://<uuid>/<seq>` under `conversation-reads`. Native `write` MUST accept `chat://<uuid>` under `chat-messaging`. Stead MUST route a Chat locator before Workspace projection, and that route MUST need no Machine. The reader MUST accept the resource-specific selectors of `conversation-reads`. It MUST reject extra locator components before datastore access. Chat scheme registration MUST NOT enable prompt imports. `edit` MUST follow the structured refusal of `conversation-reads`.

#### Scenario: Chat reads need no Machine

- **WHEN** an admitted Chat read runs without a reachable current Machine
- **THEN** it reads the owner datastore, and it does not bind or contact a Machine

#### Scenario: Workspace does not alter Chat authority

- **WHEN** a bound Chat reads `chat://`
- **THEN** the result uses the trusted owner datastore, not a Workspace path

#### Scenario: A Chat write needs no Machine

- **WHEN** an admitted `write` on `chat://<uuid>` runs without a reachable current Machine
- **THEN** it sends the Chat-to-Chat message through the owner datastore and contacts no Machine

### Requirement: A write result carries no content

A successful `write` on a file locator or a Knowledge locator MUST store the mutated locator and the `created` or `replaced` marker. It MUST also store the line count of the written file as `lineCount`. A successful `write` on a Chat locator MUST store the canonical locator and the delivery of `chat-messaging`. A successful `write` MUST NOT store the written content or a diff. The owner UI MUST render the written content from the `content` argument of the call.

#### Scenario: A stored write is status only

- **WHEN** the model writes a 216-line file
- **THEN** the stored result carries `created: true` and `lineCount: 216`
- **AND** it carries no `content` and no `diff` key

#### Scenario: A stored Chat write holds its delivery

- **WHEN** the model writes to `chat://<uuid>`, and the message starts a Run
- **THEN** the stored result carries the canonical locator and the delivery `started`
- **AND** it carries no `content` key and no `created` marker

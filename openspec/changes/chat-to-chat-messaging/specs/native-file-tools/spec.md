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

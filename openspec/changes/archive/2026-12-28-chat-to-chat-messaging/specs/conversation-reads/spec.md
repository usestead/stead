## REMOVED Requirements

### Requirement: Chat locators do not admit mutations or implicit imports

**Reason**: `write` on a Chat locator now sends a Chat-to-Chat message under `chat-messaging`, so the scenario "A Chat write is still unavailable" is no longer true.

**Migration**: "Chat locators do not admit edits or implicit imports" keeps the `edit` refusal, the import rule, the authority rule, and the selector rule.

## ADDED Requirements

### Requirement: Chat locators do not admit edits or implicit imports

`edit` MUST refuse an admitted Chat locator with `unsupported_operation`, without effects or Run admission. `write` on a Chat locator MUST follow `chat-messaging`. A registered Chat reader MUST NOT make `@chat://` a prompt import. A Chat locator MUST grant no file access, Machine access, share authority, or alias. An unsupported selector MUST fail before a source lookup.

#### Scenario: A Chat edit is still unavailable

- **WHEN** an admitted `edit` targets an owned Chat locator
- **THEN** the call returns `unsupported_operation` and creates no message or Run

#### Scenario: Chat registration does not expand imports

- **WHEN** an owner message contains `@chat://<id>/1`
- **THEN** prompt preparation treats it as prose and performs no implicit Chat read

#### Scenario: Raw keeps the visible boundary

- **WHEN** an owner reads a message with `:raw`
- **THEN** the result omits line prefixes but exposes no reasoning, tool part, or context item

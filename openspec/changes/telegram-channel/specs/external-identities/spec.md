## MODIFIED Requirements

### Requirement: Own-rows isolation under FORCE RLS

External identity rows MUST be visible and mutable only to the user that owns them, under forced
row-level security on `app.current_user_id`. A transaction without an identity MUST see zero rows. One
exception exists. A channel ingress context MUST read only the rows of its own provider, and it MUST NOT
write a row.

#### Scenario: Cross-tenant invisibility

- **WHEN** a user queries external identities
- **THEN** only rows with their own `user_id` are returned, and other users' rows cannot be read, updated, or deleted

#### Scenario: Unlink own identity

- **WHEN** a user deletes one of their own external identity rows
- **THEN** it is removed; deleting by id alone never affects another user's row

#### Scenario: Channel ingress resolves an account

- **WHEN** a transaction with the ingress context of `telegram` reads external identities
- **THEN** it sees the rows of the provider `telegram` and no row of another provider

#### Scenario: Channel ingress cannot write

- **WHEN** a transaction with only the ingress context updates or deletes an external identity
- **THEN** no row changes

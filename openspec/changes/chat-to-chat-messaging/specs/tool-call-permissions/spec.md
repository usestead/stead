## ADDED Requirements

### Requirement: Chat writes match the canonical Chat locator

The `write` group MUST authorize a Chat write on its canonical locator, `chat://<uuid>`. Canonicalization MUST use the same parser as execution, and it MUST normalize scheme and UUID case. Reject clauses MUST also inspect the submitted spelling. A whole-tool allow can admit a Chat write. RLS MUST remain mandatory in every permission mode.

#### Scenario: Case cannot evade a Chat reject

- **WHEN** the `write` group rejects `^chat://`
- **THEN** a `write` with the `path` `CHAT://<UUID>` is rejected before a Chat query

#### Scenario: A whole-tool write allow admits owned Chats

- **WHEN** the example `write` group has `allow: true` and no reject clause that matches
- **THEN** a write to an owned Chat passes the policy without a special group

#### Scenario: A narrow allow grants no Chat write

- **WHEN** only a clause for `^kb://` allows `write`
- **THEN** a write to `chat://<uuid>` fails `no_allow` before a Chat query

#### Scenario: Bypass does not open another owner

- **WHEN** a `bypass` Run of owner A calls `write` with the locator of a Chat of owner B
- **THEN** the call returns `not_found`, because RLS still applies

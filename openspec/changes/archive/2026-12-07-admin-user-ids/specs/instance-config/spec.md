## ADDED Requirements

### Requirement: Operator-configured Administration user IDs

The installation configuration MUST accept an optional top-level `adminUserIds` array of unique, nonblank Stead user ID strings. The API MUST match IDs exactly against the authenticated Stead user ID. An absent or empty array MUST grant no Administration access. The API MUST NOT expose or accept changes to the list.

#### Scenario: Explicit IDs grant access

- **WHEN** the operator lists two Stead user IDs and starts the API
- **THEN** the API grants Administration access only to those authenticated users

#### Scenario: No implicit grant

- **WHEN** `adminUserIds` is absent or empty
- **THEN** the API denies Administration access to all users, including the first registered user and organization owners

#### Scenario: Invalid list fails startup

- **WHEN** `adminUserIds` is not an array or contains a blank, duplicate, or non-string entry
- **THEN** the API rejects the configuration at startup

#### Scenario: Removal applies to an existing session

- **WHEN** the operator removes a user ID and all serving API replicas use the new configuration
- **THEN** the API denies Administration access on that user's next request, even with a valid session
- **AND** the session stays valid for ordinary signed-in use

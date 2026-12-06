## MODIFIED Requirements

### Requirement: Org-unit HTTP lifecycle surface

The API MUST expose the org-unit lifecycle under `/api/v1/org-units`. It MUST support list by path, read one unit, create root, create child, update, and delete. `PATCH` MUST support rename, settings, and move. A `parentId` of `null` moves a unit to root. The API MUST validate requests and define response types in OpenAPI.

The API MUST require a valid session and `adminUserIds` membership for all six lifecycle operations. It MUST return `401` without valid authentication and `403` for a signed-in user outside the list. A listed user MUST still pass the existing organization checks. The API MUST return `403` for denied actions, `404` for invisible units, and `409` for integrity conflicts.

#### Scenario: Move via PATCH

- **WHEN** a listed user with the necessary organization roles sends a valid `PATCH` to move a subtree
- **THEN** the API moves the subtree and returns the updated unit with its new `path`

#### Scenario: Concurrent-reorganization conflict is honest

- **WHEN** an authorized API write causes a path-integrity conflict at commit
- **THEN** the API returns `409` with retry instructions

#### Scenario: Direct lifecycle requests require the list

- **WHEN** a signed-in user outside the list calls any lifecycle operation directly
- **THEN** the API returns `403` without organization data or changes, even if the user owns the target organization

#### Scenario: Listed user does not gain access to another organization's rows

- **WHEN** a listed user has no access to another organization's units under the existing organization rules
- **THEN** the list omits those units, a direct read returns `404`, and write requests cannot change their rows

#### Scenario: Listed user can create a root

- **WHEN** a listed user sends a valid root creation request with no existing organization membership
- **THEN** the API creates the root under the existing creator rules

#### Scenario: Separate membership operations keep their rules

- **WHEN** a signed-in user outside the list calls a separate membership endpoint
- **THEN** the endpoint uses the existing membership authorization rules without a check against `adminUserIds`

## ADDED Requirements

### Requirement: Current caller Administration access probe

`GET /api/v1/admin/access` MUST return only `{ "allowed": boolean }` for the authenticated caller. It MUST return `401` without valid authentication. The API MUST send `Cache-Control: no-store`. The API MUST NOT accept a target user ID or return any configured IDs.

#### Scenario: Probe reports only the caller's access

- **WHEN** a listed user and an unlisted user each call the probe with a valid session
- **THEN** the probe returns `200` with `allowed: true` for the listed user and `allowed: false` for the unlisted user
- **AND** neither response returns the access list

#### Scenario: Probe rejects missing or invalid authentication

- **WHEN** a request to the probe has no valid session
- **THEN** the probe returns `401` with no access decision

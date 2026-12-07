## MODIFIED Requirements

### Requirement: Organizations overview

The web app MUST provide an Administration area separate from personal `/settings`. The primary rail MUST put the Administration entry directly above the user-profile block, in its own group. The user menu MUST NOT include an Administration entry. The Administration area MUST have its own section navigation. It MUST show disabled entries for Users & accounts, Model providers, Connectors, Policies, and Audit log.

The Organizations section MUST show each org unit visible to the user in a tree ordered by path. It MUST show connector lines and each unit's type: `organization`, `group`, `team`, or `department`. It MUST offer controls to expand and collapse branches or the full tree. It MUST offer an action to create a root organization.

#### Scenario: Admin area is distinct from personal settings

- **WHEN** a listed user opens Administration from the primary rail
- **THEN** the web app opens Administration with its own section navigation and no Organizations card in personal `/settings`

#### Scenario: Rail entry placement matches the shell design

- **WHEN** the web app renders the primary rail on desktop for a listed user
- **THEN** it shows Administration in its own group directly above the user-profile block and not in the user menu

#### Scenario: Former settings route redirects

- **WHEN** a listed user opens the former `/settings/organizations` route
- **THEN** the web app redirects to `/admin/organizations`

#### Scenario: Mobile shows the Administration link for listed users

- **WHEN** the web app renders the primary rail on mobile for a listed user
- **THEN** it shows an Administration link that opens the area

#### Scenario: First-run empty state

- **WHEN** a listed user opens Organizations with no visible org units
- **THEN** the web app explains what an organization is and offers a create action

#### Scenario: Tree renders with real hierarchy affordances

- **WHEN** an org unit has children
- **THEN** the web app shows the unit type icon, connector lines, and a control to expand or collapse the branch
- **AND** the web app hides the subtree when the user collapses the branch

#### Scenario: Node surfaces membership at a glance

- **WHEN** the web app shows an org unit in the tree
- **THEN** it shows the member count and distinguishes the user's direct role from a role inherited from an ancestor

#### Scenario: Selected-unit footer is visible from first paint

- **WHEN** the web app shows a tree with one or more visible org units
- **THEN** it selects the first visible row and shows the selected unit's breadcrumb, effective role, and disabled membership control in the footer
- **AND** the footer identifies the source unit for an inherited role
- **AND** the footer updates when the user selects a different row

## REMOVED Requirements

### Requirement: Administration entry and create-root gating (instance-gating seam)

**Reason:** The old rule admits any signed-in user and defers the Administration check to a future policy.

**Migration:** Add the authorized Stead user IDs to `adminUserIds` before upgrade. The Administration access rule replaces the old rule.

## ADDED Requirements

### Requirement: Administration access

The web app MUST require an API decision that grants Administration access before it serves any `/admin` page. It MUST hide the Administration entry unless the API grants access. The web app MUST NOT use an organization role as an alternative grant.

#### Scenario: Entry and direct links are denied

- **WHEN** a signed-in user is not on the list
- **THEN** the web app hides the Administration entry on desktop and mobile
- **AND** direct and in-app navigation to `/admin` or its child pages shows an access-denied state without Administration content
- **AND** the former `/settings/organizations` route does not grant access

#### Scenario: Listed user can navigate directly

- **WHEN** the API grants a user access and the user opens a direct Administration link
- **THEN** the web app shows that Administration page

#### Scenario: No API decision grants no access

- **WHEN** the API cannot confirm Administration access for the current session
- **THEN** the web app does not show the Administration entry or serve Administration content

#### Scenario: A new page request does not retain access

- **WHEN** a signed-in user loses access and sends a new request for an Administration page
- **THEN** the web app uses a fresh API decision and shows the access-denied state

### Requirement: Administration access in the current-user response

`GET /auth/v1/me` MUST include `canAccessAdministration` for the authenticated caller. The API MUST send `Cache-Control: no-store`. The API MUST NOT include the access list or accept a target user ID for this decision.

#### Scenario: Current-user response reports the caller's access

- **WHEN** a listed user and an unlisted user each call `GET /auth/v1/me` with a valid session
- **THEN** the response includes `canAccessAdministration: true` for the listed user and `canAccessAdministration: false` for the unlisted user

#### Scenario: Invalid authentication returns no decision

- **WHEN** a request to `GET /auth/v1/me` has no valid session
- **THEN** the API returns `401` without an Administration access decision

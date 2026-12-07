# org-admin-ui

## Purpose

The web app's management surface for organizations, units, and members: the dedicated Administration area, real org-unit tree management, and spec-mandated domain-error UX. The members panel is temporarily withdrawn (an owner-accepted regression) — a sequenced fast-follow change re-homes it into the Administration area and re-adds its requirement.

## Requirements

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
- **AND** a divider separates the footer from the tree, and the footer uses a muted background
- **AND** the footer updates when the user selects a different row

### Requirement: Unit management actions

For each unit the UI SHALL offer create-child, rename, move (choose a new parent from units the user administers, or root), and delete — issuing the corresponding API calls and reflecting the server's answer. The UI SHALL NOT locally re-implement authorization: actions may be offered and the server's 403 handled honestly. In addition, the UI SHALL reflect two structural invariants **pre-emptively**, so users do not hit an avoidable server error, and destructive or ownership-affecting actions SHALL require an explicit confirmation naming the consequence.

#### Scenario: Delete on a non-leaf is explained, not attempted

- **WHEN** a user invokes delete on a unit that still has child units
- **THEN** the UI explains units are deleted leaf-first and directs them to move or delete the children first, without sending a delete request that would 4xx

#### Scenario: Move picker excludes illegal targets

- **WHEN** a user opens the move picker for a unit
- **THEN** the unit itself and all of its descendants are absent from the candidate parents, "make root" is offered, and candidates are presented with their hierarchy visible

#### Scenario: Delete requires confirmation naming the consequence

- **WHEN** a user confirms deletion of a leaf unit
- **THEN** a confirmation dialog names the unit and the memberships that will be removed before any request is sent

#### Scenario: Server denial surfaces honestly

- **WHEN** the API returns `403` for an action because the user lacks the necessary organization role
- **THEN** the web app explains that the action requires an admin or owner role on the unit or an ancestor

#### Scenario: An open page reports loss of Administration access

- **WHEN** the API reports that a lifecycle action requires Administration access
- **THEN** the web app tells the user to contact the operator for Administration access
- **AND** it does not report a missing organization role

### Requirement: Domain error semantics in UX copy

The UI SHALL map the API's domain conflicts to specific, actionable copy: last-owner violations ("transfer ownership first"), duplicate membership ("already a member"), concurrent reorganization ("the tree changed — refreshed, try again" with an automatic query refetch).

#### Scenario: Last-owner conflict

- **WHEN** the sole owner attempts to leave their organization from the UI
- **THEN** the UI explains ownership must be transferred first and points at the role-change control

### Requirement: Design-system conformance

All new screens SHALL be composed from `@workspace/ui` primitives and semantic tokens per DESIGN.md — no ad-hoc colors, spacing, or one-off components.

#### Scenario: Review gate

- **WHEN** the org-admin screens are reviewed against DESIGN.md's Do/Don't (§10)
- **THEN** no ad-hoc color or non-token styling is present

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

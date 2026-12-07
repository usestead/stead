# org-units

## Purpose

The nested organizational-unit tree (SPEC §6.1/§7.2): creation, visibility, rename, move, delete; id-based materialized-path invariants and their DB-level enforcement; concurrency guarantees for structural writes.

## Requirements

### Requirement: Nested org-unit tree with materialized id-paths

The system SHALL model organizational units as an arbitrarily nested tree (`organization`, `group`, `team`, `department` node types), where each unit carries a materialized path composed of ancestor **ids** (`rootId/…/selfId`). A root unit's path SHALL be its own id. Renames SHALL never change any path; only moves SHALL.

`project` is NOT an org-unit type: projects are their own entity (see the `projects` capability) and the former `'project'` enum value is removed from the type vocabulary at the datastore level.

#### Scenario: Root creation

- **WHEN** an authenticated user creates a root org unit
- **THEN** the unit is persisted with `parent_id = NULL` and `path` equal to its own id, the creator is recorded in `created_by`, and an absent `type` defaults to `organization` (server-side, for every client)

#### Scenario: Child creation materializes the ancestor path

- **WHEN** a child is created under a parent with path `P`
- **THEN** the child's path is exactly `P/<child-id>`

#### Scenario: Rename does not touch paths

- **WHEN** a unit anywhere in a tree is renamed
- **THEN** no `path` value in the tree changes

#### Scenario: The project type value is gone

- **WHEN** a unit is created or updated with type `'project'` (via the API or direct SQL)
- **THEN** the write is rejected — the enum no longer contains the value and the create DTO no longer accepts it

#### Scenario: Stray project-typed rows are converted, not lost

- **WHEN** the vocabulary migration runs against a database containing `project`-typed org units
- **THEN** those rows are converted to type `'group'` and all their other columns (path, parent, memberships) are untouched

### Requirement: Per-node settings

Each org unit SHALL carry a `settings` JSON object (default `{}`) holding node-scoped configuration (SPEC §7.2). In this change the platform only stores and returns it; interpretation and inheritance are the config resolver's job (#46).

#### Scenario: Settings persist per node

- **WHEN** a unit is created with (or updated to hold) a settings object
- **THEN** subsequent reads of that unit return the same object, and other units' settings are unaffected

### Requirement: DB-enforced path/parent integrity

The database SHALL enforce, independent of application code, that at transaction commit every org unit satisfies: `parent_id IS NULL AND path = id`, or `path = (parent's current path) || '/' || id`. Violations SHALL abort the transaction.

#### Scenario: Direct SQL cannot corrupt the tree

- **WHEN** a write (any client, including direct SQL) commits an org unit whose path does not match its parent's current path
- **THEN** the transaction is rejected by the database

#### Scenario: Partial reparent cannot orphan descendants

- **WHEN** a write reparents a unit with a self-consistent new path but does not rewrite its descendants' paths
- **THEN** the transaction is rejected by the database (each modified row is validated against both its parent and its direct children)

#### Scenario: Concurrent move and child-creation cannot produce a stale path

- **WHEN** a subtree move and a child creation under a unit in that subtree execute concurrently
- **THEN** the operations serialize (or one aborts with a retryable conflict) and the committed tree satisfies the path invariant

### Requirement: Subtree move

The system SHALL support moving a unit (with its whole subtree) under a new parent, or to root, rewriting every descendant path prefix consistently in one transaction. A move into the unit's own subtree SHALL be rejected.

#### Scenario: Move rewrites the whole subtree

- **WHEN** a unit with descendants is moved under a new parent
- **THEN** the unit's path becomes `<new parent path>/<unit-id>` and every descendant path is rebased onto the new prefix in the same transaction

#### Scenario: Move into own subtree is rejected

- **WHEN** a caller attempts to move a unit under itself or any of its descendants
- **THEN** the request fails with a validation error and no row changes

### Requirement: Deletion is explicit and leaf-first

Deleting an org unit SHALL be restricted to units without children (FK `RESTRICT` — no silent subtree cascade) and SHALL cascade-remove only that unit's memberships.

#### Scenario: Deleting a unit with children is refused

- **WHEN** a caller deletes a unit that has child units
- **THEN** the deletion is rejected

#### Scenario: Deleting a leaf removes its memberships

- **WHEN** a childless unit is deleted by an authorized caller
- **THEN** the unit and its membership rows are removed

### Requirement: Row-level-secured visibility and administration

All org-unit access SHALL be enforced by FORCE row-level security keyed on `app.current_user_id`: visibility requires a membership on the unit or any ancestor (or being the creator — bootstrap edge); creating children and updating requires an admin-tier (`owner`/`admin`) membership on the path; deleting requires `owner` on the path. Absent identity context SHALL yield zero rows (fail closed).

#### Scenario: Stranger sees nothing

- **WHEN** a user with no membership anywhere in a tree queries org units
- **THEN** no unit of that tree is returned, and creating a child under any of its units is denied by the datastore

#### Scenario: Unscoped context fails closed

- **WHEN** a query runs without `app.current_user_id` set
- **THEN** zero org-unit rows are visible and all writes are denied

### Requirement: Org-unit HTTP lifecycle surface

The API MUST expose the org-unit lifecycle under `/api/v1/org-units`. It MUST list visible units in path order. It MUST support single-unit reads, root and child creation, updates, and deletion through `DELETE`. `PATCH` MUST support rename, settings, and move. A `parentId` of `null` moves a unit to root. The API MUST validate lifecycle requests with `class-validator` DTOs. It MUST use OpenAPI annotations to define explicit response types for all lifecycle operations.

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

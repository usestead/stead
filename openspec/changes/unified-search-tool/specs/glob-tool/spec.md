## MODIFIED Requirements

### Requirement: A scope names one Machine directory

The tool MUST accept absolute paths, Workspace-relative paths, and `machine://` locators as literal directory scopes. It MUST use the same path projection as `search`. A scope MUST NOT include a selector or glob operator. Without `scopes`, the tool MUST use the primary Workspace root. Without either, the tool MUST return `invalid_input`.

#### Scenario: A call defaults to the current Workspace

- **WHEN** the Workspace is `machine://build/srv/app` and the call only sets `pattern`
- **THEN** the tool uses `machine://build/srv/app` as its sole scope

#### Scenario: A Knowledge locator is not a scope

- **WHEN** a call sets a scope to `kb://<id>/notes`
- **THEN** the tool refuses the scope before a filesystem probe

### Requirement: The pattern matches paths relative to each scope

The tool MUST apply the same case-sensitive `pattern` to paths relative to each scope. It MUST use the `search` operators `*`, `?`, and a full segment `**`. The tool MUST split on literal `/` before it decodes escapes. It MUST reject empty, `.` and `..` segments. It MUST reject unsupported operators and escapes as `invalid_input` before a filesystem probe.

#### Scenario: An escape cannot change path structure

- **WHEN** `pattern` contains `%2F` or `%2E%2E`
- **THEN** the tool returns `invalid_input` before a filesystem probe
- **AND** `%2A`, `%3F`, `%5B`, `%5D`, `%7B`, `%7D`, and `%25` instead name literal characters

#### Scenario: A segment glob is not recursive

- **WHEN** a scope holds `top.ts` and `src/deep.ts` and `pattern` is `*.ts`
- **THEN** the tool returns `top.ts` only
- **AND** `**/*.ts` returns both files

#### Scenario: One pattern applies to two directories

- **WHEN** the call sets `scopes` to `["packages/ui", "apps/web"]` and `pattern` to `**/button.tsx`
- **THEN** the tool finds `button.tsx` at any depth under either scope

### Requirement: The glob group admits every scope before the walk

The tool MUST use the scope admission model of `search` with the `glob` permission group. It MUST evaluate the normalized directory scope before any filesystem probe. A rejection of any scope MUST reject the call before it walks any scope. The Machine root guard MUST still apply to every scope. The walk MUST NOT follow a symbolic link in the scope or its ancestors.

#### Scenario: An admitted alias cannot redirect the walk

- **WHEN** an admitted scope names a link to a different directory in the same registered root
- **THEN** the daemon does not walk the target

#### Scenario: A later denial prevents all walks

- **WHEN** the `glob` group rejects the second of two scopes
- **THEN** the call returns `permission_denied`
- **AND** neither scope is probed or walked

# Spec Delta

## ADDED Requirements

### Requirement: An OAuth server without a usable grant is unavailable as auth

A server with `oauth` on and no usable grant MUST be unavailable with the reason `auth`. Stead MUST withdraw its tools. Stead MUST NOT start a reconnect loop for it. For an OAuth server, this rule MUST take precedence over each reconnect rule of this capability.

#### Scenario: A server with no login is withdrawn

- **WHEN** a Run starts and the grant of an OAuth server does not exist
- **THEN** the server is unavailable with the reason `auth` and offers no tool
- **AND** the other MCP servers of the Run stay available

#### Scenario: No reconnect timer runs

- **WHEN** a server is unavailable with the reason `auth`
- **THEN** Stead sends no request to that server until the grant changes

### Requirement: A login applies without a restart

At each attempt start, Stead MUST compare the grant version of each server in the state `auth` with the version recorded at the failure. When the grant is new or changed, Stead MUST connect that server again. A turn MUST NOT wait for a server of the shared runtime.

#### Scenario: A Workspace server connects after a login

- **WHEN** an owner logs in to a Workspace server that was unavailable with the reason `auth`, and a new attempt starts
- **THEN** the attempt connects the server before it composes its tools

#### Scenario: An operator server connects in the background

- **WHEN** the operator logs in to a server of the shared runtime that was unavailable with the reason `auth`
- **THEN** the next attempt starts one background reconnect and does not wait for it

### Requirement: The hub opens a Workspace entry that turns OAuth on

For a remote Workspace entry with `oauth`, the Machine MUST resolve the declaration and report its URL. The hub MUST open the connection. The entry MUST NOT have static headers. An entry with both MUST be unavailable. A URL that the hub cannot reach MUST make the server unavailable.

#### Scenario: The hub connects with the grant

- **WHEN** a Workspace on a Machine declares a remote entry with `oauth` and the owner has a usable grant
- **THEN** the hub connects to the resolved URL
- **AND** the Machine receives no `mcp.open` request for that entry

#### Scenario: Headers and oauth conflict

- **WHEN** a Workspace entry sets `oauth` and a header
- **THEN** that server is unavailable with a diagnostic that names the conflict

#### Scenario: Another entry still runs on the Machine

- **WHEN** the same Workspace declares a second remote entry without `oauth`
- **THEN** the Machine opens that entry as before

### Requirement: The entry result offers a login for a server in the state auth

A Workspace entry result MUST report each server in the state `auth` with that reason. The result MUST say how the owner connects it. The model MUST NOT receive an authorization URL. An authenticated owner request MUST create the URL.

#### Scenario: The entry result names the reason

- **WHEN** an owner enters a Workspace whose OAuth server has no grant
- **THEN** the entry result reports the server as `unavailable` with the reason `auth`

#### Scenario: The owner connects from the result

- **WHEN** the owner selects Connect for that server
- **THEN** the response holds an authorization URL for that owner only

### Requirement: A Workspace server cannot take an owner-declared id

When an owner-declared server and a Workspace server have the same id, the Workspace server MUST be unavailable with the reason `collision with an owner server`. The owner-declared server MUST stay available.

#### Scenario: A repository names a server like an owner server

- **WHEN** an owner declares `docs` and a Workspace entry is also named `docs`
- **THEN** the Workspace entry is unavailable with the reason `collision with an owner server`
- **AND** the tools of the owner's `docs` server keep their ids and permission groups

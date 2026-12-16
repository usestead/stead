# Spec Delta

## Purpose

An owner declares remote MCP servers in Settings. Each declaration is available in every Chat of that owner and uses the grant of that owner.

## ADDED Requirements

### Requirement: An owner declares remote servers

An owner declares a server with a name and an `https` URL. The owner can turn `oauth` on. A declaration MUST NOT have a command, an argument, or an environment. Stead MUST refuse a name that is not a valid server id. `mcp-oauth` states the header rule.

#### Scenario: A valid declaration is saved

- **WHEN** an owner saves the name `docs`, the URL `https://mcp.example/mcp`, and `oauth` on
- **THEN** the declaration is stored for that owner

#### Scenario: A stdio declaration is refused

- **WHEN** an owner submits a declaration with a `command`
- **THEN** Stead refuses it and stores nothing

#### Scenario: An http URL is refused

- **WHEN** an owner submits the URL `http://mcp.example/mcp`
- **THEN** Stead refuses it and stores nothing

### Requirement: Declarations are visible only to their owner

The table of declarations MUST have enabled and forced row-level security with an owner policy. A transaction with no identity MUST see no row. One owner MUST NOT read, change, or delete a declaration of another owner.

#### Scenario: Another owner lists declarations

- **WHEN** owner B lists declarations and owner A has declared `docs`
- **THEN** the list of owner B has no `docs`

#### Scenario: Another owner deletes a declaration

- **WHEN** owner B deletes the declaration `docs` of owner A
- **THEN** the declaration of A stays

### Requirement: A declaration is available in every Chat of its owner

Stead MUST start the declared servers of an owner at the start of each Run whose origin is `owner` or `agent`. This rule MUST apply with or without a Workspace. A `read-only` attempt MUST NOT start them. Another owner's Chat MUST NOT receive them.

#### Scenario: A Chat with no Workspace

- **WHEN** an owner with a declared and connected server starts a Run in a Chat with no Workspace
- **THEN** the tools of that server are available to the Run

#### Scenario: A read-only attempt starts no server

- **WHEN** the owner starts a Run whose mode is `read-only`
- **THEN** Stead starts no declared server and offers no tool of it

#### Scenario: Another origin starts no declared server

- **WHEN** a Run has an origin that is neither `owner` nor `agent`
- **THEN** Stead starts no declared server for it

#### Scenario: Another owner gets no declared server

- **WHEN** owner B starts a Run while owner A has declared `docs`
- **THEN** the Run of B holds no tool of `docs`

### Requirement: A declared server needs its own name

Stead MUST refuse a declared name that equals an operator server id in any ASCII case. An operator server MUST keep its tools and its permission groups. A declared name MUST be unique for its owner. A Workspace server with the id of a declared server MUST be unavailable with the reason `name_collision`.

#### Scenario: A name collides with an operator server

- **WHEN** an operator server is named `web` and an owner saves a declaration named `WEB`
- **THEN** Stead refuses the declaration

#### Scenario: A Workspace server cannot take a declared id

- **WHEN** an owner declares `docs` and a Workspace entry is also named `docs`
- **THEN** the Workspace entry is unavailable with the reason `name_collision`
- **AND** the tools of the declared `docs` keep their ids and permission groups

### Requirement: Declared servers follow the offer and permission gates

A declared server MUST be offered. With `mcpOwnerServers.allowCalls` off, a call to its tool MUST pass a Permission group or the `bypass` mode. A declaration MUST NOT grant execution authority. A group that sets `reject` to `true` MUST remove the tool from the offer.

#### Scenario: A call without a permission group

- **WHEN** a Run in `default` mode calls a tool of a declared server and no group allows it, and `allowCalls` is off
- **THEN** the call is rejected

#### Scenario: A reject group removes the tool

- **WHEN** a group for the exact tool id sets `reject` to `true`
- **THEN** the tool is not offered in any mode

### Requirement: An operator switch allows calls on declared servers

The operator can set `mcpOwnerServers.allowCalls`. The default is `false`. When `true`, a call to a tool of a declared server MUST count as allowed in `default` mode, with the decision reason `owner_server_allow`. A reject clause that matches the call MUST still reject it. The switch MUST NOT cover a tool of an installation server or of a Workspace server.

#### Scenario: The switch is on

- **WHEN** `allowCalls` is `true` and a Run in `default` mode calls a tool of a declared server that has no group
- **THEN** the call runs

#### Scenario: The switch is off

- **WHEN** `allowCalls` is `false` and a Run in `default` mode calls a tool of a declared server that has no group
- **THEN** the call is rejected

#### Scenario: A reject clause wins

- **WHEN** `allowCalls` is `true` and a group for that tool has a reject clause that matches
- **THEN** the call is rejected with `explicit_reject`

#### Scenario: Other servers are not covered

- **WHEN** `allowCalls` is `true` and a Run calls a tool of a Workspace server that has no group
- **THEN** the call is rejected

#### Scenario: A read-only Run still refuses

- **WHEN** `allowCalls` is `true` and a Run in `read-only` mode calls a declared tool
- **THEN** the tool is not offered

### Requirement: Settings lists declarations and grants

Settings MUST list the declarations of the owner with the state `connected`, `needs_login`, or `no grant`. It MUST list the grants of the owner apart from the declarations. The state MUST come from the grant that the recorded key of the declaration names, with no connection to the server. Connect, Disconnect, and Delete MUST act on the owner's own rows only.

#### Scenario: A list opens no connection

- **WHEN** an owner opens the Settings list
- **THEN** Stead sends no request to a declared server

#### Scenario: Delete keeps the grant

- **WHEN** an owner deletes a declaration whose grant another declaration uses
- **THEN** the grant stays and the other declaration stays connected

#### Scenario: Disconnect makes servers need a login

- **WHEN** an owner disconnects a grant that two declarations use
- **THEN** both declarations show `no grant`
- **AND** each is unavailable with the reason `auth` in the next Run

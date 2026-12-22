# owner-mcp-servers Specification

## Purpose

An owner declares remote MCP servers in Settings. Stead offers their tools in every Chat of that owner, with the grant or header value of that owner. It uses them only inside Runs that the owner or an agent starts.

## Requirements

### Requirement: An owner declares remote servers

An owner declares a server with a name, a URL, and one authentication mode. A declaration MUST NOT have a command, an argument, an environment, or `authorizationServer`. Stead MUST refuse a name that is not a valid server id. The URL MUST use `https` in every authentication mode. It MUST NOT hold a user name or a password.

#### Scenario: A valid declaration is saved

- **WHEN** an owner saves the name `docs`, the URL `https://mcp.example/mcp`, and the mode `oauth`
- **THEN** the declaration is stored for that owner

#### Scenario: A stdio declaration is refused

- **WHEN** an owner submits a declaration with a `command`
- **THEN** Stead refuses it and stores nothing

#### Scenario: An http URL is refused

- **WHEN** an owner submits the URL `http://mcp.example/mcp`
- **THEN** Stead refuses it and stores nothing

#### Scenario: A URL with a password is refused

- **WHEN** an owner submits the URL `https://user:pass@mcp.example/mcp`
- **THEN** Stead refuses it and stores nothing

#### Scenario: A listed host does not allow http

- **WHEN** the operator lists `mcp.lan` and an owner submits `http://mcp.lan/mcp` with the mode `none`
- **THEN** Stead refuses it and stores nothing

#### Scenario: A declaration names an authorization server

- **WHEN** an owner submits a declaration with `authorizationServer`
- **THEN** Stead refuses it and stores nothing

### Requirement: A declaration has one authentication mode

Each declaration MUST have exactly one authentication mode: `oauth`, `none`, or `header`. The mode `oauth` uses the owner grant of `mcp-oauth`. The mode `none` sends no Credential. The mode `header` sends one header value of the owner. A save of a declaration with the mode `header` MUST hold a value, and its URL MUST use `https`. Only the purge can remove the value later.

#### Scenario: A header declaration needs a value

- **WHEN** an owner saves a declaration with the mode `header` and no value
- **THEN** Stead refuses it and stores nothing

### Requirement: A header name follows a fixed rule

The header name MUST be `Authorization` or MUST start with `X-`, compared in any ASCII case. It MUST be a valid HTTP field name. Stead MUST refuse a hop-by-hop header and each name that starts with `X-Forwarded-`. Stead MUST also refuse `X-Real-IP`, `X-HTTP-Method-Override`, and `X-Method-Override`. The value MUST NOT hold a CR, an LF, or another control character, and it MUST NOT be longer than 8 KiB.

#### Scenario: An allowed header name

- **WHEN** an owner saves the header name `x-api-key` with a value
- **THEN** Stead stores the declaration

#### Scenario: Another header name is refused

- **WHEN** an owner submits the header name `Cookie` or `Proxy-Authorization`
- **THEN** Stead refuses it and stores nothing

#### Scenario: A reserved X- header is refused

- **WHEN** an owner submits the header name `X-Forwarded-For`
- **THEN** Stead refuses it and stores nothing

#### Scenario: A line break in the value is refused

- **WHEN** an owner submits a header value that holds an LF
- **THEN** Stead refuses it and stores nothing

### Requirement: A header value is write-only

Stead MUST store the header value as an owner Credential, as `credential-store` defines. An API response MUST NOT hold the value after the save. Settings MUST show only that a value is set. The value MUST join the protected values of the server. It MUST NOT appear in model context, owner output, logs, Run events, or persisted errors. This rule does not cover a value that the owner writes in a Chat message. The model can copy such a value into a tool call. Stead MUST refuse that call before it reaches the server, and the message, the stored arguments and Run events of the call, and the later model context of that Chat can hold the value. For this case only, this rule replaces the secrecy rules of `mcp-tools` and `mcp-oauth` for the value. Logs and persisted errors MUST NOT hold it.

#### Scenario: A read returns no value

- **WHEN** the owner lists or reads a declaration with the mode `header`
- **THEN** the response holds the header name and the fact that a value is set, and no value

#### Scenario: A server echoes the header value

- **WHEN** a result of the server holds the header value
- **THEN** the tool observation holds the redaction marker and not the value

### Requirement: A header value goes only to the declared origin

Stead MUST attach the header value only to a request to the origin of the declared URL. Stead MUST NOT attach it to a request after a redirect. Stead MUST NOT send it to a Machine daemon.

#### Scenario: A redirect carries no header value

- **WHEN** the declared server answers with a redirect to another origin
- **THEN** no request to that origin holds the header

### Requirement: A changed origin needs a new header value

An update that changes the origin of the URL of a declaration with the mode `header` MUST carry a new value. Stead MUST refuse such an update without a new value, and the stored value MUST stay with the old origin. An update that keeps the origin can keep the stored value.

#### Scenario: A new origin without a value is refused

- **WHEN** an owner changes the URL of a header declaration from `https://a.example/mcp` to `https://b.example/mcp` and sends no value
- **THEN** Stead refuses the update and no request to `b.example` holds the old value

#### Scenario: A new path on the same origin keeps the value

- **WHEN** an owner changes the URL from `https://a.example/mcp` to `https://a.example/v2/mcp` and sends no value
- **THEN** Stead stores the new URL and keeps the value

### Requirement: A changed header name needs a new header value

An update that changes the header name of a declaration MUST carry a new value. Stead MUST refuse such an update without a new value, and the declaration MUST stay the same.

#### Scenario: A new header name without a value is refused

- **WHEN** an owner changes the header name from `X-Api-Key` to `Authorization` and sends no value
- **THEN** Stead refuses the update, and the stored name and value stay the same

### Requirement: A purged header value leaves the declaration

The purge of `credential-store` can delete a header row that a declaration references. The declaration MUST stay, and its reference to the header row MUST become null in the same statement. Its server MUST then be unavailable with the reason `header_missing`. That reason means that the value was removed and the owner must enter it again. Stead MUST NOT give the server the reason `auth` for it. Settings MUST show that the value was removed and offer to enter a new one. An update with a new value MUST make the declaration usable again.

#### Scenario: The purge removes a header value

- **WHEN** the purge deletes the header row of the declaration `docs`
- **THEN** the declaration `docs` stays and has no header value
- **AND** in the next Run, `docs` is unavailable with the reason `header_missing`, and no request holds a header value

#### Scenario: The owner enters the value again

- **WHEN** the header value of `docs` was purged and the owner sends an update with a new value
- **THEN** Settings shows that a value is set, and the next Run connects `docs` with the new value

### Requirement: Header values are visible only to their owner

A user other than the owner of a declaration MUST NOT read its header state, use its value, replace it, or delete it. Another owner MUST NOT read, list, use, or overwrite the value through the API, Settings, a Run, or the store.

#### Scenario: Another owner cannot overwrite the value

- **WHEN** owner B sends an update with a new header value for the declaration `docs` of owner A
- **THEN** the value of owner A stays the same and the request changes no row

#### Scenario: Another owner cannot use the value

- **WHEN** owner B declares a server with the same URL as the header declaration of owner A
- **THEN** no request of a Run of owner B holds the value of owner A

### Requirement: A rejected header value needs no login

A 401 response to a declared server with the mode `header` MUST NOT give the server the reason `auth`. Stead MUST NOT write a grant state for it. The server MUST follow the reconnect rules of a remote server with a static header, inside Run attempts only. The owner replaces the value in Settings.

#### Scenario: A header server gets a 401

- **WHEN** a declared server with the mode `header` answers the initialize request with HTTP 401
- **THEN** the server is unavailable with a reason other than `auth`
- **AND** the Run adds no login notice for it

### Requirement: Every connection of a declared server uses address admission

Stead MUST apply the fixed refusal set of `mcp-oauth` to each connection of a declared server, in each authentication mode. A host in `mcpOAuth.privateHosts` MUST NOT be exempt for a connection to the declared URL. For a declaration with the mode `oauth`, `mcp-oauth` exempts a listed host only for an authorization-server request.

#### Scenario: A declared server names loopback

- **WHEN** an owner declares `https://127.0.0.1:8080/mcp` with the mode `none`
- **THEN** the server is unavailable and Stead sends no request to that address

#### Scenario: A declared server names a listed private host

- **WHEN** the operator lists `10.0.0.5` and an owner declares `https://10.0.0.5/mcp` with the mode `none` or `header`
- **THEN** the server is unavailable and Stead sends no request to that address

#### Scenario: A declared server redirects to a private address

- **WHEN** a declared server answers with a redirect to a private address that the operator did not list
- **THEN** Stead sends no request to that address

### Requirement: Declarations are visible only to their owner

The table of declarations MUST have enabled and forced row-level security with an owner policy. A transaction with no identity MUST see no row. One owner MUST NOT read, change, or delete a declaration of another owner.

#### Scenario: Another owner lists declarations

- **WHEN** owner B lists declarations and owner A has declared `docs`
- **THEN** the list of owner B has no `docs`

#### Scenario: Another owner deletes a declaration

- **WHEN** owner B deletes the declaration `docs` of owner A
- **THEN** the declaration of A stays

#### Scenario: Another owner inserts a declaration for A

- **WHEN** owner B inserts a declaration row whose owner is owner A
- **THEN** the database refuses the insert

#### Scenario: No identity sees no declaration

- **WHEN** a transaction with no identity reads the table of declarations
- **THEN** it sees no row

### Requirement: A declaration is available in every Chat of its owner

Stead MUST start the declared servers of an owner at the start of each Run whose origin is `owner` or `agent`. This rule MUST apply with or without a Workspace. A `read-only` attempt MUST NOT start them. The Run of another owner MUST NOT receive them.

#### Scenario: A Chat with no Workspace

- **WHEN** an owner with a declared and connected server starts a Run in a Chat with no Workspace
- **THEN** the tools of that server are available to the Run

#### Scenario: A read-only attempt starts no server

- **WHEN** the owner starts a Run whose mode is `read-only`
- **THEN** Stead starts no declared server and offers no tool of it

#### Scenario: Another owner gets no declared server

- **WHEN** owner B starts a Run while owner A has declared `docs`
- **THEN** the Run of B holds no tool of `docs`

### Requirement: A declared server needs its own name

Stead MUST refuse a declared name that equals an operator server id in any ASCII case. An operator server MUST keep its tools and its permission groups. A declared name MUST be unique for its owner in any ASCII case. A Workspace server whose id equals a declared id in any ASCII case MUST be unavailable with the reason `name_collision`. A declared server MUST be unavailable with that reason when the operator later adds a server whose id equals its id in any ASCII case.

#### Scenario: A name collides with an operator server

- **WHEN** an operator server is named `web` and an owner saves a declaration named `WEB`
- **THEN** Stead refuses the declaration

#### Scenario: Two declarations differ only by case

- **WHEN** an owner has the declaration `docs` and saves another declaration named `DOCS`
- **THEN** Stead refuses the second declaration

#### Scenario: An operator server is added later

- **WHEN** an owner declared `docs` and the operator then adds `mcpServers.docs`
- **THEN** the declared `docs` is unavailable with the reason `name_collision` at the next client start
- **AND** the operator server keeps its tools and permission groups

#### Scenario: A Workspace server cannot take a declared id

- **WHEN** an owner declares `docs` and a Workspace entry is named `Docs`
- **THEN** the Workspace entry is unavailable with the reason `name_collision`
- **AND** the tools of the declared `docs` keep their ids and permission groups

### Requirement: Declared servers follow the offer and permission gates

A declared server MUST be offered. With `mcpOwnerServers.allowCalls` off, a call to its tool MUST pass a permission group or the `bypass` mode. A declaration MUST NOT grant execution authority. A group that sets `reject` to `true` MUST remove the tool from the offer.

#### Scenario: A call without a permission group

- **WHEN** a Run in `default` mode calls a tool of a declared server, no group allows it, and `allowCalls` is off
- **THEN** the call is rejected

#### Scenario: A reject group removes the tool

- **WHEN** a group for the exact tool id sets `reject` to `true`
- **THEN** the tool is not offered in any mode

### Requirement: An operator switch allows calls on declared servers

The operator can set `mcpOwnerServers.allowCalls`. The default is `false`. When it is `true`, a call to a tool of a declared server can have no permission group for its exact tool id. That call MUST count as allowed in `default` mode, with the decision reason `owner_server_allow`. A group for that id MUST govern the call. The switch MUST NOT cover a tool of an operator server or of a Workspace server. `tool-call-permissions` holds the scenarios of the implicit allow.

#### Scenario: The owner-server switch is off

- **WHEN** `allowCalls` is `false` and a Run in `default` mode calls a tool of a declared server that has no group
- **THEN** the call is rejected

#### Scenario: A read-only Run still refuses

- **WHEN** `allowCalls` is `true` and a Run in `read-only` mode starts
- **THEN** no tool of a declared server is offered

### Requirement: A declared server set follows a fixed lifecycle

Stead MUST key the set of declared servers by Chat and by the declaration generation of the owner. It MUST start the set at a Run start, except in a `read-only` attempt. It MUST stop an idle set after 30 minutes. It MUST discard a set when the generation changes. An edit during a Run MUST apply at the next client start. Each server of the set is an owner-scoped server, so `mcp-tools` and `mcp-oauth` limit its requests to Run attempts.

#### Scenario: An edit during a Run waits

- **WHEN** an owner edits a declaration while a Run uses its server
- **THEN** that Run keeps the old set and the next client start uses the new one

#### Scenario: An idle set stops

- **WHEN** no Run uses a declared set for 30 minutes
- **THEN** Stead stops its clients

#### Scenario: A new generation replaces the set

- **WHEN** the generation of the owner declarations differs from that of a live set
- **THEN** Stead discards the live set at the next client start

#### Scenario: A header server sends nothing outside a Run

- **WHEN** a declared server with the mode `header` disconnects while no attempt is active
- **THEN** Stead sends no request with the header value until the next attempt starts

### Requirement: Settings lists declarations, grants, and bindings

Settings MUST list the declarations of the owner. Each declaration with the mode `oauth` MUST show the state `active`, `needs login`, or `not stored`, as `credential:status` names them. The state MUST come from the grant that the recorded key of the declaration names, with no connection to the server. Settings MUST list the grants and the grant bindings of the owner apart from the declarations.

#### Scenario: A list opens no connection

- **WHEN** an owner opens the Settings list
- **THEN** Stead sends no request to a declared server

#### Scenario: Two declarations show one grant

- **WHEN** two declarations name the same resource and issuer and the owner has one grant
- **THEN** both declarations use that grant

#### Scenario: Delete keeps the grant

- **WHEN** an owner deletes a declaration whose grant another declaration uses
- **THEN** the grant stays and the other declaration stays connected

#### Scenario: Disconnect makes servers need a login

- **WHEN** an owner disconnects a grant that two declarations use
- **THEN** both declarations show `not stored`
- **AND** each is unavailable with the reason `auth` in the next Run
- **AND** Settings lists no binding of that grant

### Requirement: Settings actions act on the rows of the owner

Settings MUST offer Connect on declarations with the mode `oauth` and on bindings. It MUST offer Disconnect on grants and bindings, and Delete on declarations. Each action MUST act on the rows of that owner only. Settings MUST offer no Confirm, because the login card in the Chat owns it.

#### Scenario: Connect on a binding

- **WHEN** the owner selects Connect on a binding whose grant is `not stored`
- **THEN** Stead starts an owner login for the entry of that binding

#### Scenario: An action names a row of another owner

- **WHEN** owner B sends Disconnect for a grant id of owner A
- **THEN** the request changes no row

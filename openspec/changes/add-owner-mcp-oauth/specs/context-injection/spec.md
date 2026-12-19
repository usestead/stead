## ADDED Requirements

### Requirement: The MCP login card is a declared display-only part

The MCP login card is a declared display-only part of a stored reply. `mcp-tools` writes it on a Workspace entry result and as a login notice. Its fields are the server name, the resource origin, the issuer host, the registrable-domain warning, the action, and a link to Settings. A Confirm card also holds the definition digest and its key id. Request assembly MUST omit the whole part, as it omits each other declared display-only part. Compaction input, the search projection, recall, a public share, and a shared fork MUST also omit it. The tool result that the model receives for the entry MUST name the server and the reason `auth` only.

#### Scenario: A Confirm card stays out of model input

- **WHEN** a reply holds a login card with Confirm, a digest, and a key id, and the next Run assembles its request
- **THEN** the request holds no field of the card
- **AND** the entry tool result in the request names the server and the reason `auth` only

#### Scenario: Compaction omits a login card

- **WHEN** compaction summarizes a stretch of a Chat that holds a login card
- **THEN** the compaction input holds no field of the card

#### Scenario: A shared fork omits a login card

- **WHEN** another user makes a shared fork of a Chat that holds a login card
- **THEN** the fork holds no login card

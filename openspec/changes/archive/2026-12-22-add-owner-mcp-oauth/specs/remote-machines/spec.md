## MODIFIED Requirements

### Requirement: Workspace MCP servers of a Machine Workspace run from the Machine

The Machine MUST read the Workspace MCP files of a Workspace on it, the host Machine included. The Machine MUST resolve interpolation against its own environment and filesystem. The Machine MUST start stdio servers and open HTTP servers itself, with the HTTP safeguards of the hub. A remote entry with `oauth` is the exception. The hub opens that entry, and the Machine reports its resolved URL. The Machine MUST refuse such an entry when its URL holds an interpolation token, as `mcp-tools` states. For each other entry, the hub MUST send only a server name, never a command, URL, or header. The protocol client, admission, shadow rules, permissions, and redaction MUST stay on the hub.

#### Scenario: Localhost means the Machine

- **WHEN** a Machine Workspace's `.mcp.json` declares `"storybook": { "type": "http", "url": "http://localhost:6006/mcp" }` and Storybook runs on `devl`
- **THEN** the server's tools are offered, reached through `devl`'s `localhost`

#### Scenario: Hub secrets do not reach the Machine

- **WHEN** a Machine Workspace's `.mcp.json` uses `{env:OPENAI_API_KEY}` and only the hub defines that variable
- **THEN** that server is unavailable with the unset-variable diagnostic and no hub value is sent to `devl`

#### Scenario: Worker secrets do not reach a host Workspace server

- **WHEN** a Workspace on the host Machine uses `{env:OPENAI_API_KEY}` in `.mcp.json` and only the worker environment sets it
- **THEN** that server is unavailable with the unset-variable diagnostic

#### Scenario: The hub opens an entry with oauth

- **WHEN** a Machine Workspace's `.mcp.json` declares a remote entry with `"oauth": true`
- **THEN** the Machine reports the resolved URL and the hub opens the connection
- **AND** the Machine receives no token and no request to open that entry

#### Scenario: The Machine refuses an OAuth URL with interpolation

- **WHEN** a remote entry with `oauth` has a URL that uses `{env:TENANT}`
- **THEN** the Machine reports that entry as unavailable with a configuration diagnostic
- **AND** the Machine does not report the resolved URL, and the hub opens no connection for it

# Spec Delta

## MODIFIED Requirements

### Requirement: Remote MCP servers use the portable named-object shape

The top-level `mcpServers` setting SHALL be an object that maps server names to entries discriminated by `type`, matching the portable `.mcp.json` convention rather than inventing an array form. A remote entry SHALL be shaped exactly as `{ type, url, headers?, oauth? }`. `oauth` SHALL be `true` or an object with an optional `scope` string and an optional `authorizationServer` URL, as `mcp-oauth` defines; an entry with `oauth` SHALL use an `https` URL and SHALL NOT carry a header named `Authorization` in any letter case. A server name SHALL contain 1–56 provider-safe ASCII letters, digits, `_`, or `-`, SHALL exclude the reserved `__` namespace separator, and SHALL be unique as a JSON object key. The 56-character bound SHALL be derived from the fixed provider-independent 64-character `mcp__<server>__<tool>` budget while reserving one character for the shortest valid normalized tool segment, and configuration validation SHALL use the same bound as `mcp-tool-id-v1`. These naming rules SHALL apply to every entry regardless of `type`. Duplicate properties MUST be rejected rather than silently overwritten. `type` SHALL accept `"http"` and the explicit MCP name `"streamable-http"` as aliases for the same Streamable HTTP transport, and SHALL accept `"stdio"` for the local-process transport specified separately; any other value SHALL fail startup. `type` SHALL be required rather than inferred from which sibling fields are present. `url` SHALL be an absolute `http` or `https` URL with empty username and password components; userinfo SHALL be rejected before transport construction. `headers`, when present, SHALL map non-empty header names to string values supporting Stead's existing `{env:…}` and `{path:…}` interpolation rules. Header names that collide under ASCII case-folding SHALL be rejected before transport construction. Attempts to override `Accept`, `Content-Type`, `MCP-Protocol-Version`, `MCP-Session-Id`, `Last-Event-ID`, or another transport-owned header SHALL be detected by the same ASCII-case-folded comparison. Fields belonging to another transport's variant SHALL be rejected as unknown for this one. Unknown fields, invalid names, invalid URLs, URL userinfo, empty or colliding header names, and transport-owned headers SHALL fail startup naming only the configuration path, without printing resolved header values or credential-bearing URL text.

#### Scenario: Static bearer header resolves from a secret

- **WHEN** an MCP server header is `"Authorization": "Bearer {env:SEARCH_TOKEN}"`
- **THEN** the resolved header is supplied to that server's transport
- **AND** its value is treated as a secret by every downstream surface

#### Scenario: Portable HTTP entry loads

- **WHEN** `mcpServers.web` contains `{ "type": "http", "url": "https://example.test/mcp" }`
- **THEN** Stead configures the Streamable HTTP server named `web`

#### Scenario: Explicit Streamable HTTP alias loads

- **WHEN** `mcpServers.web.type` is `streamable-http`
- **THEN** Stead configures the same transport as `http`

#### Scenario: Duplicate server property fails startup

- **WHEN** the JSONC source declares `mcpServers.web` more than once
- **THEN** startup fails naming the duplicate property instead of keeping one value

#### Scenario: Reserved namespace separator is rejected

- **WHEN** an MCP server name contains `__`
- **THEN** startup fails before any namespaced tool id can become ambiguous

#### Scenario: Overlength server name fails startup

- **WHEN** an MCP server name contains more than 56 ASCII characters
- **THEN** startup fails before discovery using the same generated-id bound as `mcp-tool-id-v1`

#### Scenario: Reserved transport header is rejected

- **WHEN** an entry attempts to configure a transport-owned header using any case variant, such as `mcp-session-id` or `Mcp-Protocol-Version`
- **THEN** startup fails naming the header path without printing its value

#### Scenario: URL userinfo is rejected without disclosure

- **WHEN** `mcpServers.web.url` contains a username or password component
- **THEN** startup fails naming `mcpServers.web.url` without printing the credential-bearing URL

#### Scenario: Case-variant duplicate headers are rejected

- **WHEN** one server entry configures both `Authorization` and `authorization`
- **THEN** startup fails naming the colliding header paths without printing either value

#### Scenario: Missing type fails startup

- **WHEN** an `mcpServers` entry omits `type`
- **THEN** startup fails naming the entry rather than inferring a transport from its other fields

#### Scenario: Cross-variant field is rejected

- **WHEN** a remote entry also declares a field belonging to the stdio variant
- **THEN** startup fails naming the unknown field for that entry

#### Scenario: A remote entry turns OAuth on

- **WHEN** `mcpServers.docs` contains `{ "type": "http", "url": "https://example.test/mcp", "oauth": { "scope": "read" } }`
- **THEN** Stead configures the Streamable HTTP server named `docs` with OAuth on and the scope `read`

#### Scenario: An unknown oauth field fails startup

- **WHEN** `mcpServers.docs.oauth` holds a field other than `scope` and `authorizationServer`
- **THEN** startup fails naming that field

## ADDED Requirements

### Requirement: The operator configures MCP OAuth under mcpOAuth

The configuration MUST accept an optional top-level `mcpOAuth` object under the closed published schema. Its keys are `privateHosts`, `clientMetadataDocument`, and `clients`. Each is operator-only: a Workspace file or an owner declaration MUST NOT set it.

- `privateHosts` is an array. Each item MUST be an exact host name or IP literal, with an optional port. A range, a scheme, a path, userinfo, and a duplicate entry MUST fail startup. The default is an empty array.
- `clientMetadataDocument` is a boolean, or a whole-value `{env:…}` or `{path:…}` token that resolves to `true` or `false`. The default is `true`.
- `clients` is an array of configured clients. Each item MUST hold an `https` `issuer` and a `clientId`. It can hold a `clientSecret`, a `tokenEndpointAuthMethod` (`none`, `client_secret_basic`, or `client_secret_post`), and a `redirectUri`. A `clientSecret` MUST be a whole-value `{env:…}` or `{path:…}` token, and its resolved value MUST join the protected values. The default method is `none` without a secret and `client_secret_basic` with one. A secret with the method `none`, or a method other than `none` without a secret, MUST fail startup. Two items with the same exact issuer MUST fail startup.
- A `redirectUri`, when present, MUST use `https`, or `http` on a loopback host, without userinfo or a fragment. It records the redirect URI that the operator registered. A login with that client MUST fail with guidance when it differs from the redirect URI of the issuer that `mcp-oauth` defines, so the callback URI with no issuer segment always fails.

Diagnostics MUST name the configuration path and MUST NOT print a resolved secret.

#### Scenario: A private host range fails startup

- **WHEN** `mcpOAuth.privateHosts` holds `10.0.0.0/8`
- **THEN** startup fails and names `mcpOAuth.privateHosts[0]`

#### Scenario: A literal client secret fails startup

- **WHEN** a `mcpOAuth.clients` item sets `clientSecret` to literal text
- **THEN** startup fails and names its `clientSecret` path without printing the value

#### Scenario: Two clients for one issuer fail startup

- **WHEN** two `mcpOAuth.clients` items name the same issuer
- **THEN** startup fails and names the second item

#### Scenario: A configured client with the bare callback cannot log in

- **WHEN** a `mcpOAuth.clients` item sets `redirectUri` to the callback URI with no issuer segment
- **THEN** a login with that client fails with guidance that shows the redirect URI of its issuer
- **AND** Stead shows no authorization URL

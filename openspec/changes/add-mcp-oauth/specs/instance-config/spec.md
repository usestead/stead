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

### Requirement: Operator tool permissions compile before process startup completes

The configuration SHALL accept optional `tools.permissions` under the closed published schema. When omitted, the system SHALL create no permission groups, so every call is rejected; the shipped example documents the recommended portable map. There is no built-in fallback policy. A supplied map SHALL be the complete effective policy without merging; an explicit empty map SHALL reject all calls. The one exception is the implicit allow of an owner-declared MCP server tool that `tool-call-permissions` defines, which applies only when `mcpOwnerServers.allowCalls` is `true`. Every `tools.permissions` evaluation in this capability governs an attempt whose effective permission mode is `default`; a `bypass` attempt evaluates no permission group, as `tool-call-permissions` defines. It SHALL use the groups, clauses, matching syntax, and bounds defined by `tool-call-permissions`. Unknown or no-longer-configured permission keys SHALL be accepted and simply never match, so an MCP server change does not fail startup, except that a key beginning with `mcp__` SHALL be a valid MCP tool id or namespace key as the requirement "The loader derives the offered-tool list" defines; malformed clauses, all-fields allow clauses, and invalid or unsupported regex SHALL fail startup before serving requests or claiming jobs. Diagnostics SHALL identify configuration locations and static reasons without printing patterns, resolved values, or matched input. Permission strings SHALL follow the existing single-pass interpolation and doubled-opening-brace escaping contract.

#### Scenario: A no-longer-configured permission key does not fail startup

- **WHEN** a valid `tools.permissions` map contains a key for a tool that is not currently registered or configured
- **THEN** startup succeeds and the group simply never matches
- **AND** malformed clauses or invalid regex still fail startup

#### Scenario: Omitted permissions reject calls

- **WHEN** an otherwise valid configuration omits `tools.permissions` and leaves `mcpOwnerServers.allowCalls` at `false`
- **THEN** startup succeeds and the existing catalog remains available
- **AND** a call to any offered tool is rejected because no group exists
- **AND** an MCP tool is likewise rejected

#### Scenario: The owner-server switch allows a call without a group

- **WHEN** an otherwise valid configuration omits `tools.permissions` and sets `mcpOwnerServers.allowCalls` to `true`
- **THEN** a call in `default` mode to a tool of an owner-declared server is allowed with the reason `owner_server_allow`
- **AND** a call to a tool of an operator server or a Workspace server is still rejected because no group exists

#### Scenario: Explicit empty policy disables execution

- **WHEN** an operator supplies `tools.permissions: {}` and leaves `mcpOwnerServers.allowCalls` at `false`
- **THEN** no built-in permission groups are inherited
- **AND** offered tools remain visible but all calls are rejected

#### Scenario: Invalid regex is not silently ignored

- **WHEN** a configured permission regex is invalid or exceeds the supported regex syntax or size
- **THEN** the process refuses startup with a safe configuration-path diagnostic
- **AND** no partially compiled policy executes

#### Scenario: Pattern braces use existing configuration escaping

- **WHEN** an operator writes a regex quantifier using doubled opening braces in the source configuration
- **THEN** the matcher compiles the single-brace expression produced by the existing interpolation pass
- **AND** an interpolation failure follows the existing fail-closed configuration behavior

### Requirement: The loader derives the offered-tool list

The configuration MUST NOT accept `tools.allowed`. A file that sets it MUST fail startup as an unknown key.

The loader MUST derive the resolved offered-tool list from the configuration. The list MUST contain:

- every registered code-owned tool, with two exceptions: `web_search` when `webSearch` is not configured, and the native tools (`read`, `edit`, `write`, `bash`, `enter_workspace`, `exit_workspace`, `stop`) when `machines.default` is not configured;
- `mcp__<server>__*` for every configured `mcpServers` entry, which admits operator-sourced candidates only;
- every exact MCP tool id and every `mcp__<server>__*` key in `tools.permissions`.

A missing prerequisite MUST NOT fail startup. The tool MUST NOT be offered.

An owner-declared MCP server is offered to the Runs of its owner by its declaration, as `owner-mcp-servers` defines. That offer is not part of the loader list, because the loader cannot know the declarations. A `tools.permissions` value `false` or a whole-tool reject for an exact id MUST still hide that tool.

A tool is fully denied when its `tools.permissions.<id>` value is the literal `false`, or when its group has a whole-tool reject (`reject: true`). The loader MUST NOT offer a fully denied tool. A `false` value MUST NOT keep a permission group. A fully denied exact MCP id MUST stay hidden under an offered namespace.

A key in `tools.permissions` that begins with `mcp__` MUST be an exact canonical MCP tool id or exactly `mcp__<server>__*`. Otherwise startup MUST fail and name the key. An exact id MUST follow the `mcp-tool-id-v1` grammar, the 64-character bound, and the canonical tool-segment rules. The `<server>` segment MUST follow the server-id grammar: 1-56 ASCII letters, digits, `_`, or `-`, without `__`. The `*` MUST be the whole tool segment. Validation MUST NOT depend on a configured server or on discovery. A key can name a server that is not configured. So an operator can offer a Workspace-declared MCP server, whose name is unknown at startup.

An offered MCP entry MUST be an eligibility predicate over the safely admitted process-local inventory of a matching server. It MUST NOT create an identity that the inventory does not contain. Runtime admission and source ownership stay authoritative. `tools.permissions` MUST still authorize each call. An offer MUST NOT bypass a group that rejects or is absent. The one exception is the implicit allow of an owner-declared MCP server tool that `tool-call-permissions` defines.

#### Scenario: A file that sets tools.allowed fails startup

- **WHEN** the file sets `tools.allowed`, to any value
- **THEN** startup fails and names `tools.allowed` as an unknown key

#### Scenario: A false permission value hides the tool

- **WHEN** the file sets `tools.permissions.bash` to `false`
- **THEN** the offered-tool list omits `bash`
- **AND** no permission group for `bash` is kept

#### Scenario: A whole-tool reject hides the tool

- **WHEN** the `search` group in `tools.permissions` has `reject: true`
- **THEN** the offered-tool list omits `search`

#### Scenario: A missing webSearch omits web_search

- **WHEN** the file has no `webSearch` section
- **THEN** startup succeeds and `web_search` is not offered
- **AND** every other registered tool whose prerequisite is configured is offered

#### Scenario: A missing knowledge.root omits knowledge_search

- **WHEN** the file has no `knowledge.root` and sets `machines.default`
- **THEN** startup succeeds, no `knowledge_search` tool exists, and `search` is offered
- **AND** a `kb://` scope of `search` reports `unavailable` with reason `knowledge_space_unavailable`

#### Scenario: A missing machines.default omits the native tools

- **WHEN** the file has no `machines.default`
- **THEN** startup succeeds and no native tool is offered
- **AND** `web_search` and the other code-owned tools stay offered

#### Scenario: A configured MCP server offers its namespace

- **WHEN** the file configures the `mcpServers` entry `web`
- **THEN** the offered-tool list contains `mcp__web__*`
- **AND** a call to a discovered `web` tool still needs an allowing permission group

#### Scenario: A permission key opts in an undeclared MCP server

- **WHEN** `tools.permissions` contains `mcp__playwright__search` or `mcp__playwright__*` and no MCP server named `playwright` is configured
- **THEN** startup succeeds without a wait for server discovery
- **AND** the offered-tool list contains that key
- **AND** the key creates no tool identity that discovery has not admitted

#### Scenario: A denied MCP tool is hidden under an offered namespace

- **WHEN** server `web` is configured and `tools.permissions.mcp__web__delete` is `false`
- **THEN** `mcp__web__*` is offered
- **AND** the tool `mcp__web__delete` is not offered

#### Scenario: Offline MCP server does not fail boot

- **WHEN** server `web` is configured and offline
- **THEN** startup succeeds without a wait for discovery
- **AND** no eligible or unavailable tool identity is fabricated

#### Scenario: A malformed MCP permission key fails boot

- **WHEN** a `tools.permissions` key begins with `mcp__` but is neither an exact canonical MCP tool id nor the exact namespace form
- **THEN** startup fails and names the key

#### Scenario: Broad and partial wildcard keys fail boot

- **WHEN** a `tools.permissions` key is `mcp__web__se*`, has a wildcard server segment, or has multiple wildcards
- **THEN** startup fails and names the unsupported key

#### Scenario: Similar server prefix does not match

- **WHEN** `mcp__web__*` is offered alongside servers `web` and `webExtra`
- **THEN** the namespace names only the canonical `web` server
- **AND** startup validation does not treat `webExtra` as a match

#### Scenario: A denied tool is uncallable under bypass

- **WHEN** a tool is fully denied and a Run uses `bypass` mode
- **THEN** the tool is not offered and no call to it can run
- **AND** every offered built-in stays callable, because `bypass` evaluates no group

#### Scenario: A declared server is offered outside the loader list

- **WHEN** an owner declares the server `docs` and `tools.permissions` has no `mcp__docs__` key
- **THEN** the loader list holds no `mcp__docs__*` entry
- **AND** the tools of `docs` are offered to the Runs of that owner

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

### Requirement: The operator switch for owner-declared servers is mcpOwnerServers.allowCalls

The configuration MUST accept an optional top-level `mcpOwnerServers` object under the closed published schema with one key, `allowCalls`. `allowCalls` MUST be a boolean, and its default is `false`. `tool-call-permissions` defines what `true` allows.

#### Scenario: The switch defaults to off

- **WHEN** the file has no `mcpOwnerServers` entry
- **THEN** `allowCalls` is `false`

#### Scenario: An unknown key fails startup

- **WHEN** `mcpOwnerServers` holds a key other than `allowCalls`
- **THEN** startup fails and names that key

## ADDED Requirements

### Requirement: The operator switch for owner-declared servers is mcpOwnerServers.allowCalls

The configuration MUST accept an optional top-level `mcpOwnerServers` object under the closed published schema with one key, `allowCalls`. `allowCalls` MUST be a boolean, and its default is `false`. `tool-call-permissions` defines what `true` allows.

#### Scenario: The switch defaults to off

- **WHEN** the file has no `mcpOwnerServers` entry
- **THEN** `allowCalls` is `false`

#### Scenario: An unknown key of the switch fails startup

- **WHEN** `mcpOwnerServers` holds a key other than `allowCalls`
- **THEN** startup fails and names that key

## MODIFIED Requirements

### Requirement: Operator tool permissions compile before process startup completes

The configuration MUST accept optional `tools.permissions` under the closed published schema. When it is omitted, the system MUST create no permission groups, and every call is rejected. The shipped example documents the recommended portable map. No built-in fallback policy exists. A supplied map MUST be the complete effective policy, with no merge. An explicit empty map MUST reject all calls. The one exception is the implicit allow of an owner-declared MCP server tool that `tool-call-permissions` defines. It applies only when `mcpOwnerServers.allowCalls` is `true`.

Every `tools.permissions` evaluation in this capability governs an attempt whose effective permission mode is `default`. A `bypass` attempt evaluates no permission group, as `tool-call-permissions` defines. The evaluation MUST use the groups, clauses, matching syntax, and bounds that `tool-call-permissions` defines.

The configuration MUST accept unknown or no-longer-configured permission keys, and they never match. So an MCP server change does not fail startup. The exception is a key that begins with `mcp__`. It MUST be a valid MCP tool id or namespace key, as "The loader derives the offered-tool list" defines. Malformed clauses, all-fields allow clauses, and regex that is invalid or not supported MUST fail startup. They MUST fail it before the process serves requests or claims jobs. Diagnostics MUST name configuration locations and static reasons. They MUST NOT print patterns, resolved values, or matched input. Permission strings MUST follow the shipped contract of single-pass interpolation and doubled opening braces.

#### Scenario: A no-longer-configured permission key does not fail startup

- **WHEN** a valid `tools.permissions` map holds a key for a tool that is not registered or configured now
- **THEN** startup succeeds and the group never matches
- **AND** malformed clauses or invalid regex still fail startup

#### Scenario: Omitted permissions reject calls

- **WHEN** an otherwise valid configuration omits `tools.permissions` and leaves `mcpOwnerServers.allowCalls` at `false`
- **THEN** startup succeeds and the catalog stays available
- **AND** a call to any offered tool is rejected because no group exists
- **AND** a call to an MCP tool is rejected too

#### Scenario: The owner-server switch allows a call without a group

- **WHEN** an otherwise valid configuration omits `tools.permissions` and sets `mcpOwnerServers.allowCalls` to `true`
- **THEN** a call in `default` mode to a tool of an owner-declared server is allowed with the reason `owner_server_allow`
- **AND** a call to a tool of an operator server or a Workspace server is still rejected because no group exists

#### Scenario: Explicit empty policy disables execution

- **WHEN** an operator supplies `tools.permissions: {}` and leaves `mcpOwnerServers.allowCalls` at `false`
- **THEN** the policy has no built-in permission groups
- **AND** offered tools stay visible but all calls are rejected

#### Scenario: Invalid regex is not silently ignored

- **WHEN** a configured permission regex is invalid or is larger than the supported regex syntax or size
- **THEN** the process refuses startup with a safe diagnostic that names the configuration path
- **AND** no policy that is only partly compiled executes

#### Scenario: Pattern braces use existing configuration escaping

- **WHEN** an operator writes a regex quantifier with doubled opening braces in the source configuration
- **THEN** the matcher compiles the single-brace expression that the shipped interpolation pass makes
- **AND** an interpolation failure follows the shipped fail-closed configuration behavior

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
- **AND** a call to a discovered `web` tool still needs a permission group that allows it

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

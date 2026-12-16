# Spec Delta

## MODIFIED Requirements

### Requirement: Permission groups are matched by exact tool identity at call time

The system MUST accept `tools.permissions` as a map keyed by exact tool IDs. It MUST match a call against only the group whose key equals the canonical id of the executing tool. The one exception is the implicit allow of an owner-declared MCP server that this requirement defines. Unknown, unconfigured, or no-longer-configured keys MUST be accepted at startup and MUST never match. An example is a permission group left behind after an MCP server change. These keys MUST NOT fail startup. They MUST NOT create a missing tool or change a source identity. A syntactically valid configured MCP ID MUST NOT require the server to be online at startup. A key that begins with `mcp__` MUST be a valid MCP tool id or an `mcp__<server>__*` namespace key, or startup MUST fail. `instance-config` defines the offer that such a key makes. Malformed clause structure, all-fields allow clauses, and invalid or unsupported regex MUST still fail startup. Configuration MUST NOT alter source classification.

Each group MUST contain only optional `allow` and `reject`. Each MUST be `true` for a whole-tool match or an array of clauses. Omitted lists and empty arrays MUST match nothing. `false` is invalid as a list value. Each clause MUST contain exactly one non-empty string property, `literal` or `regex`, and exactly one target. The target is a non-empty string `field` or `allFields: true`. A `field` MUST name one exact top-level input property, not a nested path expression. An allow clause MUST have `field`. `allFields: true` is valid only for rejection across all string values. Missing or simultaneous targets and `allFields: false` are invalid.

The value of a whole `tools.permissions` entry can be the literal `false`. That value MUST fully deny the tool and keep no group. A group whose `reject` is `true` MUST also fully deny the tool. A fully denied tool is not offered, as `instance-config` defines. It MUST be uncallable in every permission mode, including `bypass`.

When `mcpOwnerServers.allowCalls` is `true`, a call to a tool of an owner-declared MCP server MUST count as having a whole-tool allow in `default` mode. The decision reason is `owner_server_allow`. The evaluator MUST apply it only after it checks every reject clause. A matching reject clause MUST still reject the call as `explicit_reject`. The implicit allow MUST NOT apply to a tool of an installation server or of a Workspace server.

#### Scenario: A false permission value fully denies the tool

- **WHEN** `tools.permissions.web_search` is `false`
- **THEN** `web_search` is not offered and no group is kept for it
- **AND** a call to it fails in every permission mode

#### Scenario: A whole-tool reject fully denies the tool

- **WHEN** the group of a tool has `reject: true`
- **THEN** the tool is not offered
- **AND** a call to it fails in every permission mode

#### Scenario: Per-tool whole-call allow

- **WHEN** an available tool has `allow: true` and no matching reject
- **THEN** its call passes this policy without acquiring any additional authority

#### Scenario: All-fields allow configuration is invalid

- **WHEN** an allow clause selects `allFields: true`
- **THEN** startup fails rather than allowing a call based on an arbitrary field

#### Scenario: Exact MCP policy does not grant future namespace tools

- **WHEN** `mcp__docs__*` is offered and only `mcp__docs__fetch` has a permission allow
- **THEN** a newly admitted `mcp__docs__search` remains subject to no-match rejection
- **AND** its visibility remains governed by existing catalog admission

#### Scenario: The owner-server switch allows a call

- **WHEN** `mcpOwnerServers.allowCalls` is `true` and a call in `default` mode targets a tool of an owner-declared server with no group
- **THEN** the call is allowed with the reason `owner_server_allow`

#### Scenario: A reject clause beats the implicit allow

- **WHEN** `allowCalls` is `true` and a reject clause of the tool matches the call
- **THEN** the call is rejected as `explicit_reject`

#### Scenario: The implicit allow covers no other source

- **WHEN** `allowCalls` is `true` and a call targets a tool of a Workspace server with no group
- **THEN** the call is rejected as `no_allow`

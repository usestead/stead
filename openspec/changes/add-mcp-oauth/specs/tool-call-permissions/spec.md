# Spec Delta

## MODIFIED Requirements

### Requirement: Permission groups are matched by exact tool identity at call time

The system MUST accept `tools.permissions` as a map keyed by exact tool IDs. It MUST match a call against only the group whose key equals the canonical id of the tool that executes. The one exception is the implicit allow of an owner-declared MCP server that this requirement defines. Unknown, unconfigured, or no-longer-configured keys MUST be accepted at startup and MUST never match. An example is a permission group left behind after an MCP server change. These keys MUST NOT fail startup. They MUST NOT create a missing tool or change a source identity. A syntactically valid configured MCP ID MUST NOT require the server to be online at startup. A key that begins with `mcp__` MUST be a valid MCP tool id or an `mcp__<server>__*` namespace key, or startup MUST fail. `instance-config` defines the offer that such a key makes. Malformed clause structure, all-fields allow clauses, and invalid or unsupported regex MUST still fail startup. Configuration MUST NOT alter source classification.

Each group MUST contain only optional `allow` and `reject`. Each MUST be `true` for a whole-tool match or an array of clauses. Omitted lists and empty arrays MUST match nothing. `false` is invalid as a list value. Each clause MUST contain exactly one non-empty string property, `literal` or `regex`, and exactly one target. The target is a non-empty string `field` or `allFields: true`. A `field` MUST name one exact top-level input property, not a nested path expression. An allow clause MUST have `field`. `allFields: true` is valid only for rejection across all string values. Missing or simultaneous targets and `allFields: false` are invalid.

The value of a whole `tools.permissions` entry can be the literal `false`. That value MUST fully deny the tool and keep no group. A group whose `reject` is `true` MUST also fully deny the tool. A fully denied tool is not offered, as `instance-config` defines. It MUST be uncallable in every permission mode, `bypass` included.

This exception applies when `mcpOwnerServers.allowCalls` is `true` and no permission group exists for the exact tool id of an owner-declared MCP server tool. A call to that tool MUST then count as a whole-tool allow in `default` mode. The decision reason is `owner_server_allow`. A group for that exact id MUST govern the call, and no implicit allow applies. The implicit allow MUST NOT apply to a tool of an operator server or of a Workspace server.

#### Scenario: A false permission value fully denies the tool

- **WHEN** `tools.permissions.web_search` is `false`
- **THEN** `web_search` is not offered and no group is kept for it
- **AND** a call to it fails in every permission mode

#### Scenario: A whole-tool reject fully denies the tool

- **WHEN** the group of a tool has `reject: true`
- **THEN** the tool is not offered
- **AND** a call to it fails in every permission mode

#### Scenario: Per-tool whole-call allow

- **WHEN** an available tool has `allow: true` and no reject matches
- **THEN** its call passes this policy and gets no additional authority

#### Scenario: All-fields allow configuration is invalid

- **WHEN** an allow clause selects `allFields: true`
- **THEN** startup fails, and Stead does not allow a call because of an arbitrary field

#### Scenario: Exact MCP policy does not grant future namespace tools

- **WHEN** `docs` is an operator server, `mcp__docs__*` is offered, and only `mcp__docs__fetch` has a permission allow
- **THEN** a newly admitted `mcp__docs__search` remains subject to no-match rejection
- **AND** its visibility remains governed by existing catalog admission

#### Scenario: The owner-server switch allows a call

- **WHEN** `mcpOwnerServers.allowCalls` is `true` and a call in `default` mode targets a tool of an owner-declared server with no group
- **THEN** the call is allowed with the reason `owner_server_allow`

#### Scenario: A group governs instead of the implicit allow

- **WHEN** `allowCalls` is `true` and the group of the tool has a reject clause that matches the call
- **THEN** the call is rejected as `explicit_reject`

#### Scenario: A narrow group leaves no implicit allow

- **WHEN** `allowCalls` is `true` and the group of the tool has only an allow clause that the call does not match
- **THEN** the call is rejected as `no_allow`

#### Scenario: The implicit allow covers no other source

- **WHEN** `allowCalls` is `true` and a call targets a tool of a Workspace server with no group
- **THEN** the call is rejected as `no_allow`

### Requirement: Any matching reject vetoes all matching allows

The evaluator MUST reject a call when any reject matches. Else it MUST allow a call when a whole-tool allow or at least one field allow matches. Else it MUST reject. A new order of clauses MUST NOT change the decision. A whole-tool reject MUST veto all narrower allows. Independent allow clauses MUST be alternatives, not a conjunction. An absent permission group MUST reject the call, also when the tool is offered. The one exception is the implicit allow of an owner-declared MCP server tool. "Permission groups are matched by exact tool identity at call time" defines it.

#### Scenario: Compound text containing a rejected command

- **WHEN** Bash has `allow: true`, rejects literal `git push` on `command`, and receives `git status && git push`
- **THEN** Stead rejects the entire call and executes neither command

#### Scenario: Narrow allow cannot override whole-tool rejection

- **WHEN** a tool has `reject: true` and a field-specific allow that matches
- **THEN** the call is rejected irrespective of configuration order

#### Scenario: Separate field allows are alternatives

- **WHEN** Bash has one allow for `git status` in `command` and one allow for `/repo` in `cwd`, and no reject matches
- **AND** a call submits `command: "rm file"` and `cwd: "/repo"`
- **THEN** the cwd rule allows the call, and the command rule does not have to match

#### Scenario: Visible tool without an allow

- **WHEN** a tool is available in the Run catalog but no permission allow matches
- **THEN** the call is rejected and its catalog entry remains unchanged

#### Scenario: The owner-server switch allows a tool with no group

- **WHEN** `mcpOwnerServers.allowCalls` is `true` and an owner-declared server tool has no permission group
- **THEN** the call is allowed with the reason `owner_server_allow`

## RENAMED Requirements

- FROM: `### Requirement: Operator configuration can bound grep walks`
- TO: `### Requirement: Operator configuration can bound search walks`

## MODIFIED Requirements

### Requirement: The loader derives the offered-tool list

The configuration MUST NOT accept `tools.allowed`. A file that sets it MUST fail startup as an unknown key.

The loader MUST derive the resolved offered-tool list from the configuration. The list MUST contain:

- every registered code-owned tool, with two exceptions: `web_search` when `webSearch` is not configured, and the native tools (`read`, `edit`, `write`, `search`, `bash`, `enter_workspace`, `exit_workspace`, `stop`) when `machines.default` is not configured;
- `mcp__<server>__*` for every configured `mcpServers` entry, which admits operator-sourced candidates only;
- every exact MCP tool id and every `mcp__<server>__*` key in `tools.permissions`.

A missing prerequisite MUST NOT fail startup. The tool MUST NOT be offered.

A tool is fully denied when its `tools.permissions.<id>` value is the literal `false`, or when its group has a whole-tool reject (`reject: true`). The loader MUST NOT offer a fully denied tool. A `false` value MUST NOT keep a permission group. A fully denied exact MCP id MUST stay hidden under an offered namespace.

A key in `tools.permissions` that begins with `mcp__` MUST be an exact canonical MCP tool id or exactly `mcp__<server>__*`. Otherwise startup MUST fail and name the key. An exact id MUST follow the `mcp-tool-id-v1` grammar, the 64-character bound, and the canonical tool-segment rules. The `<server>` segment MUST follow the server-id grammar: 1-56 ASCII letters, digits, `_`, or `-`, without `__`. The `*` MUST be the whole tool segment. Validation MUST NOT depend on a configured server or on discovery. A key can name a server that is not configured. So an operator can offer a Workspace-declared MCP server, whose name is unknown at startup.

An offered MCP entry MUST be an eligibility predicate over the safely admitted process-local inventory of a matching server. It MUST NOT create an identity that the inventory does not contain. Runtime admission and source ownership stay authoritative. `tools.permissions` MUST still authorize each call. An offer MUST NOT bypass a group that rejects or is absent.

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

### Requirement: Operator configuration can bound search walks

The configuration MUST accept an optional `tools.search` object with the fields
`maxFilesExamined`, `maxEntriesListed`, `maxBytesRead`, `maxFileBytes`, and
`rerank`. An absent or `null` object sets no bound and no ranking.

Each numeric field MUST be `null` or a positive integer. An absent numeric
field is `null`, and `null` sets no bound. Each numeric field MUST accept the
numeric interpolation tokens that `tools.maxStepsPerRun` accepts. Zero, a
negative number, a fraction, or an unknown field MUST fail startup and name the
configuration path.

The optional `rerank` object MUST accept one field, `model`. `model` MUST name
a `decisionModels[].id` or a `rerankModels[].id` and MUST resolve nonblank. An absent `rerank`
object MUST mean no ranking. An unknown id or a blank `model` MUST fail startup
and name `tools.search.rerank.model`.

#### Scenario: Absent grep bounds set no bound

- **WHEN** the file omits `tools.search`, sets it to `null`, or sets each of its fields to `null`
- **THEN** startup succeeds and a search walk has no file, entry, byte, or file-size bound

#### Scenario: A configured grep bound applies

- **WHEN** the file sets `tools.search.maxBytesRead` to `33554432` and a scope holds 40 MiB of text with no match
- **THEN** the search walk stops with a `byte_bound` warning after it took 32 MiB

#### Scenario: Zero is not read as unlimited

- **WHEN** `tools.search.maxFilesExamined` resolves to `0`
- **THEN** startup fails and names `tools.search.maxFilesExamined`

#### Scenario: An unknown grep field fails startup

- **WHEN** the file sets `tools.search.deadlineSeconds`
- **THEN** startup fails and names the unknown configuration path

#### Scenario: The grep rerank block names a catalog entry

- **WHEN** the file sets `tools.search.rerank.model` to an id in `decisionModels[]`
- **THEN** startup succeeds and `search` can rank its file runs with that decision model

#### Scenario: An unknown grep rerank model fails startup

- **WHEN** the file sets `tools.search.rerank.model` to an id that neither `decisionModels[]` nor `rerankModels[]` defines
- **THEN** startup fails and names `tools.search.rerank.model`
- **AND** no walk ranks its results

#### Scenario: A blank grep rerank model fails startup

- **WHEN** the file sets `tools.search.rerank.model` to a blank string or a value that resolves to blank
- **THEN** startup fails and names `tools.search.rerank.model`
- **AND** no walk ranks its results

#### Scenario: An absent grep rerank block keeps walk order

- **WHEN** the file sets no `tools.search.rerank` object
- **THEN** startup succeeds and every `search` call keeps walk order

#### Scenario: The grep rerank block names a rerank model

- **WHEN** the file sets `tools.search.rerank.model` to an id in `rerankModels[]`
- **THEN** startup succeeds and `search` can rank its file runs with that rerank model

## ADDED Requirements

### Requirement: Retired search configuration fails startup

Startup MUST fail on a `tools.grep` object and name `tools.search` as its replacement. Startup MUST fail on `grep`, `knowledge_search`, or `search_conversations` in `tools.promptFiles` or `models[].toolPromptFiles`, and direct the operator to `search`. A stale `tools.permissions` group with one of these ids MUST stay inert. It MUST NOT restore a declaration, an executor, or authority.

#### Scenario: A leftover grep block fails startup

- **WHEN** the file sets `tools.grep.maxBytesRead`
- **THEN** startup fails and the message names `tools.search`

#### Scenario: A retired prompt override fails startup

- **WHEN** the file sets `tools.promptFiles.knowledge_search`
- **THEN** startup fails and the message directs the operator to `search`

#### Scenario: A stale permission group stays inert

- **WHEN** `tools.permissions` holds a `search_conversations` group with a whole-tool allow
- **THEN** startup succeeds and no `search_conversations` tool is offered or callable

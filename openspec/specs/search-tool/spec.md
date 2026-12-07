# search-tool Specification

## Purpose

Gives a Run one content search over the corpora it can read: host paths, `machine://`, `kb://`, `skill://`, `chat://`, and `artifact://`. A pattern search matches literal text or RE2 patterns and can prove absence. A query search ranks corpus items by relevance and never claims completeness.

## Requirements

### Requirement: The search tool accepts one strict input object

The code-owned `search` tool MUST declare the `read_only` classification. Its input MUST be one strict object. The tool MUST reject an unknown property as `invalid_input`. The fields are `patterns`, `query`, `scopes`, `literal`, `ignoreCase`, `limit`, and `objective`. The tool MUST NOT record a `native.attempt` effect, because it changes nothing.

#### Scenario: Unknown property is refused

- **WHEN** the model submits `{ "patterns": ["x"], "include": "*.ts" }`
- **THEN** the tool returns `invalid_input`
- **AND** no scope is admitted and no file is opened

#### Scenario: A cursor is refused

- **WHEN** the model submits `{ "patterns": ["x"], "cursor": "abc" }`
- **THEN** the tool returns `invalid_input`

#### Scenario: No native attempt is recorded

- **WHEN** a search call runs over a host scope
- **THEN** no `native.attempt` event is appended

### Requirement: The input fields have fixed bounds

`patterns` MUST be an array of 1 to 8 strings of 1 to 512 UTF-8 bytes each. `query` MUST be a string of 1 to 1,000 UTF-16 code units. `scopes` MUST be an array of 1 to 16 strings. `literal` and `ignoreCase` MUST be booleans with default `false`. `limit` MUST be an integer from 1 to 20, default 20. `objective` MUST be a string of 1 to 2,000 UTF-16 code units.

#### Scenario: Nine patterns are refused

- **WHEN** `patterns` holds nine strings
- **THEN** the tool returns `invalid_input`

#### Scenario: An objective longer than 2,000 code units is refused

- **WHEN** the model submits an `objective` of 2,001 UTF-16 code units
- **THEN** the tool returns `invalid_input`
- **AND** no scope is admitted and no file is opened

#### Scenario: A long query is refused

- **WHEN** the model submits a `query` of 1,001 UTF-16 code units
- **THEN** the tool returns `invalid_input`

### Requirement: A call uses exactly one mode

A call with `patterns` is a pattern search. A call with `query` is a query search. A call MUST contain exactly one of `patterns` and `query`, or the tool MUST return `invalid_input`. A query search MUST NOT contain `literal`, `ignoreCase`, or `objective`. A query search MUST contain `scopes`.

#### Scenario: Both modes are refused

- **WHEN** the model submits `patterns` and `query` in one call
- **THEN** the tool returns `invalid_input`

#### Scenario: An objective in a query search is refused

- **WHEN** a query search contains `objective`
- **THEN** the tool returns `invalid_input`
- **AND** the message tells the model that the query is the ranking key

#### Scenario: A query search without scopes is refused

- **WHEN** a query search omits `scopes` inside an entered Workspace
- **THEN** the tool returns `invalid_input`
- **AND** the message names the scope kinds that support query search

### Requirement: A pattern search matches with RE2 or literal text

The tool MUST compile each pattern with RE2 syntax through a linear-time engine. When the engine rejects a pattern, the tool MUST return `invalid_pattern` with the engine message and the pattern index. The tool MUST NOT run an engine that backtracks or rewrite a rejected pattern. When `literal` is `true`, the tool MUST match each pattern as literal text. The patterns are a disjunction.

#### Scenario: Backreference is refused by the engine

- **WHEN** a pattern is `(a)\1`
- **THEN** the tool returns `invalid_pattern` with the engine message and index `0`
- **AND** no scope is admitted and no file is opened

#### Scenario: Literal mode keeps metacharacters

- **WHEN** `literal` is `true` and a pattern is `a.b(`
- **THEN** only lines that contain the text `a.b(` match

### Requirement: An objective changes no match

`objective` states what a pattern search looks for. It MUST NOT change which lines match, which warnings appear, or `complete`. It can only change the order of a ranked result.

#### Scenario: An objective changes no match

- **WHEN** one call runs twice over one scope, with an `objective` and without one, and no rerank model is configured
- **THEN** both results hold the same passages
- **AND** both results carry the same `warnings` and the same `complete`

### Requirement: Search adapters declare their scope family and modes

Each scope family MUST have one search adapter that a feature registers. An adapter MUST declare its locator scheme and the modes it supports. A mode is pattern search with RE2 patterns, pattern search with literal patterns only, or query search. The tool MUST resolve each scope to the adapter of its scheme. A scope whose scheme has no adapter MUST fail the call as `invalid_path`.

#### Scenario: An unregistered scheme is refused

- **WHEN** a scope is `ftp://host/path`
- **THEN** the tool returns `invalid_path` before any permission decision

#### Scenario: The shipped adapters declare their modes

- **WHEN** the tool resolves scopes of each shipped family
- **THEN** host paths, `machine://`, `kb://`, `skill://`, and `artifact://` support pattern search with RE2 patterns
- **AND** `chat://` supports pattern search with literal patterns only and query search

### Requirement: A mode that a scope does not support fails the call

Before any permission decision or adapter work, the tool MUST check the mode of the call against the adapter of each scope. When an adapter does not support the mode, the tool MUST return `unsupported_mode`. The message MUST name each such scope and the modes its adapter supports. A pattern search with `literal: false` MUST fail on an adapter that supports literal patterns only.

#### Scenario: A query over a Machine path fails before the walk

- **WHEN** a query search names `chat://` and `machine://devl/repo`
- **THEN** the tool returns `unsupported_mode` and names `machine://devl/repo` with pattern search
- **AND** no scope is admitted and no file is opened

#### Scenario: A regular expression over Chats fails

- **WHEN** a pattern search names `chat://` without `literal: true`
- **THEN** the tool returns `unsupported_mode`
- **AND** the message says that `chat://` accepts literal patterns

### Requirement: A walked scope is a host, Machine, Knowledge, or skill locator

A walked scope MUST have one of these forms:

- an absolute host path,
- a relative host path that the entered Workspace resolves,
- `machine://<name><absolute path>`,
- `kb://`, which names every current Knowledge Space of the Run owner,
- `kb://<space-id>/<path>`,
- `skill://`, which names every package in the effective catalog of the Chat without unselected manual-only entries,
- `skill://<name>` or `skill://<name>/<path>`.

#### Scenario: Host scope inside a Machine Workspace

- **WHEN** the Chat's Workspace is `machine://devl/home/me/shop` and a scope is `/home/me/shop/src/**`
- **THEN** the tool searches `machine://devl/home/me/shop/src/**`

#### Scenario: Parent segments are resolved before admission

- **WHEN** a scope is `/home/u/repo/../../../etc/**`
- **THEN** the admitted prefix is `/etc/`
- **AND** an allow on `/home/u/repo/` does not admit the call

### Requirement: A walked scope normalizes its path before admission

When the Workspace of the Chat is on a Machine, a host scope MUST map to that Machine with the Workspace host mapping of `read`. The tool MUST normalize a host or Machine scope lexically before any other step. It MUST resolve `.` and `..` segments and collapse repeated separators, without a filesystem probe.

#### Scenario: Repeated separators collapse

- **WHEN** a scope is `/home/u//repo/./src/**`
- **THEN** the admitted prefix is `/home/u/repo/src/`

### Requirement: A walked scope can contain a glob

The tool MUST recognize a glob operator only as a literal `*` or `?` in the path part. `*` and `?` MUST NOT match a path separator. `**` as a whole segment MUST match zero or more segments. `%2A` and `%3F` MUST name literal characters. A scope with no glob MUST name a directory or one regular file, and the tool searches a directory recursively.

#### Scenario: Glob in the path part

- **WHEN** a scope is `kb://<id>/notes/**/*.md`
- **THEN** every Markdown file beneath `notes` in that Space is a candidate
- **AND** `kb://<id>/notes/other.txt` is not a candidate

#### Scenario: Encoded asterisk is a literal character

- **WHEN** a scope is `kb://<id>/a%2Ab/`
- **THEN** the tool searches the directory named `a*b`
- **AND** no glob is applied

### Requirement: Some walked scope spellings are refused

The scheme, the Machine name, the Space identifier, and the skill name MUST NOT contain a glob operator. The tool MUST NOT parse a selector on a walked scope, so a colon in a host or Machine scope is part of the path. In a `kb://` or `skill://` scope the tool MUST refuse a literal colon as `invalid_path` and name the `%3A` spelling.

#### Scenario: Glob in the Space identifier is refused

- **WHEN** a scope is `kb://*/notes`
- **THEN** the tool returns `invalid_path`

#### Scenario: A colon in a host scope is part of the path

- **WHEN** a scope is `/home/u/repo/v:1/**`
- **THEN** the tool searches the directory named `v:1`
- **AND** no selector is parsed

### Requirement: Scopes outside the registered families are refused

The tool MUST refuse these scopes as `invalid_path` before admission:

- a `media://` scope,
- an `http://` or `https://` scope,
- a `file:` alias with a remote host,
- a bare `machine://` or `machine://<name>` with no path,
- a scope with an unknown scheme,
- a glob operator that the tool does not support, such as `{a,b}` or `[ab]`.

The error MUST name an unsupported operator.

#### Scenario: Web scope is refused

- **WHEN** a scope is `https://example.test/docs`
- **THEN** the tool returns `invalid_path` before any permission decision or request

#### Scenario: Media, remote alias, and unknown scheme are refused

- **WHEN** a scope is `media://<id>`, `file://nas/share`, or `ftp://host/path`
- **THEN** the tool returns `invalid_path` before any permission decision

### Requirement: An omitted scopes field names the Workspace root

When a pattern search omits `scopes` and a Workspace is entered, the tool MUST search the Workspace root. When no Workspace is entered, the tool MUST return `invalid_input`. That error MUST name the scope kinds the process can serve. It MUST NOT list Space identifiers, Machine names, or host paths.

#### Scenario: Omitted scopes inside a Workspace

- **WHEN** the Chat entered `/home/u/repo` and the model submits only `patterns`
- **THEN** the tool searches `/home/u/repo` recursively

#### Scenario: Omitted scopes without a Workspace

- **WHEN** no Workspace is entered and the model submits only `patterns`
- **THEN** the tool returns `invalid_input`
- **AND** the message names only scope kinds, never a Space identifier, a Machine name, or a host path

### Requirement: A Chat scope names the Chats of the Run owner

A Chat scope MUST be `chat://` or `chat://<chatId>`, each with an optional `:D` date selector that the `conversation-reads` capability defines. `chat://` names every owned Chat that chat search covers. `chat://<chatId>` names one owned Chat. A message locator or another selector MUST fail as `invalid_path`. An unknown, foreign, or `read`-refused Chat MUST give the scope outcome `unavailable` with reason `not_found`.

#### Scenario: A date window narrows the Chats

- **WHEN** a scope is `chat://:D2026-09`
- **THEN** only messages with a timestamp in September 2026, instance time, can give a passage

#### Scenario: A message locator is not a scope

- **WHEN** a scope is `chat://<chatId>/7`
- **THEN** the tool returns `invalid_path`

#### Scenario: A foreign Chat looks missing

- **WHEN** a scope names a Chat of another owner
- **THEN** that scope reports `unavailable` with reason `not_found`
- **AND** the result is identical for a Chat that does not exist

#### Scenario: A refused Chat looks missing

- **WHEN** the `read` group rejects `chat://<chatId>` and a scope names that Chat
- **THEN** that scope reports `unavailable` with reason `not_found`

### Requirement: A Chat scope searches titles and visible message text

A Chat scope MUST search the Chat title and the visible user and assistant message text that chat search covers. It MUST NOT search reasoning, tool parts, context items, or attachments. A passage MUST use the message locator `chat://<chatId>/<messageSeq>:L<start>-<end>` from the `chat-search` capability. A title-only match MUST give the Chat locator with no excerpt.

#### Scenario: A tool result is not searched

- **WHEN** a Chat holds the text `secret-token` only in a tool result
- **THEN** a search for `secret-token` over `chat://` gives no passage of that Chat

#### Scenario: A title match carries no message

- **WHEN** the literal pattern matches only the title of a Chat
- **THEN** the corpus item carries the Chat locator and no passage excerpt

### Requirement: A pattern search on a Chat scope matches literal text through the chat search index

A pattern search on a Chat scope MUST select candidates through the chat search index and titles, then verify each literal pattern as a substring of a visible message line or of the title. `ignoreCase` MUST apply the same case rule as on other scopes. A Chat corpus item MUST hold at most 20 passages in message order. The scope MUST return at most 50 Chats, newest latest activity first, then the Chat identifier.

#### Scenario: A literal match in an old Chat is found

- **WHEN** a Chat from 2025 holds the line `Endesa tariff 2.0TD`
- **THEN** a literal search for `2.0TD` over `chat://` returns that Chat with the line in a passage

#### Scenario: Case is ignored on request

- **WHEN** `ignoreCase` is `true` and the literal pattern is `endesa`
- **THEN** a message line that contains `Endesa` matches

#### Scenario: A title match under a date window needs an in-range message

- **WHEN** a literal pattern matches only the title of a Chat and the scope is `chat://:D2026-09`
- **THEN** the Chat is returned only if it has an eligible message in September 2026

### Requirement: A Chat pattern search does not prove absence

An index can miss a match: text that a chunk boundary or Unicode normalization splits, or a message that the index does not hold yet. A Chat scope in a pattern search MUST therefore report the outcome `indexed`, not `complete`. A pattern search with an `indexed` scope MUST carry `complete: false`.

#### Scenario: No literal match in any Chat

- **WHEN** a literal pattern occurs in no indexed message and no title
- **THEN** the result holds no Chat corpus item, the `chat://` scope reports `indexed`, and the result carries `complete: false`

#### Scenario: Another owner's Chats are never candidates

- **WHEN** another owner has a Chat with a line that contains the literal pattern
- **THEN** the result does not name that Chat and counts none of its messages

### Requirement: A query search on a Chat scope uses the chat search ranking

A query search on a Chat scope MUST rank Chats with the fused relevance path of the `chat-search` capability. The query is its query text. It MUST return at most 50 Chats, each with at most one passage. A date window MUST qualify candidates by in-range message timestamps before rank selection.

#### Scenario: A paraphrase is found through the vector leg

- **WHEN** an embedding model is configured and a Chat says `tariff` while the query says `electricity pricing`
- **THEN** the Chat can appear in the ranked result

#### Scenario: A window excludes an out-of-range match

- **WHEN** a query matches a passage whose message timestamp is outside the `:D` window
- **THEN** the result holds no passage of that message

### Requirement: An artifact scope names stored tool results of the Chat

An artifact scope MUST be `artifact://`, which names every artifact of the current Chat, or one artifact locator `artifact://<tool>-<n>` or `artifact://<tool>-<n>/<part>`. A selector MUST fail as `invalid_path`. An unknown or `read`-refused artifact MUST give the scope outcome `unavailable` with reason `not_found`. The search MUST number lines as `read` does.

#### Scenario: A spilled command output is searched

- **WHEN** `artifact://bash-12/stdout` holds 40,000 lines and line 31,002 contains `ERROR`
- **THEN** a search for `ERROR` over that scope returns a passage `artifact://bash-12/stdout:L31001-31003`

#### Scenario: Another Chat's artifact is not found

- **WHEN** a scope names an artifact of another Chat
- **THEN** that scope reports `unavailable` with reason `not_found`

### Requirement: An artifact source line is matched whole

An artifact part stores a long source line as several line pieces. The search MUST test each source line whole, across its pieces. The passage locator MUST cover each piece of a matched source line.

#### Scenario: A match across two pieces is found

- **WHEN** a source line of 12,000 code units stores `TOKEN` across the boundary of its two pieces
- **THEN** a search for `TOKEN` returns one passage that covers both pieces

### Requirement: Artifact lines that read withholds give no passage

An artifact passage MUST pass the same finding checks that a `read` of the artifact applies. A line whose finding the `read` group withholds MUST NOT match, MUST NOT appear as context, and MUST NOT be counted in the result.

#### Scenario: A newly rejected source is withheld

- **WHEN** a stored `search` artifact holds passages from `/home/u/secrets/` and the operator then adds a `read` reject for that directory
- **THEN** a search over that artifact gives no passage from those lines

### Requirement: Each scope is admitted against the search group

The tool MUST evaluate the `tools.permissions.search` group once per scope, before any adapter work, under the search scope projection that `tool-call-permissions` defines. An absent `search` group MUST reject the call. When the group rejects any scope, the tool MUST return `permission_denied` and search no scope. A bypassed Run MUST record one bypass decision for the call.

#### Scenario: One refused scope refuses the call

- **WHEN** two scopes are submitted and a reject clause matches the second
- **THEN** the tool returns `permission_denied` with the second scope's decision
- **AND** no file beneath the first scope is opened

#### Scenario: An omitted scope is admitted as the Workspace root

- **WHEN** the Chat entered `/home/u/repo`, the model submits only `patterns`, and the `search` group rejects `literal: "/home/u/repo/"` on `scopes`
- **THEN** the tool returns `permission_denied`
- **AND** no file is opened

### Requirement: A scope is admitted on its literal prefix

The literal prefix of a scope is the scope without each segment from the first segment that contains a glob operator. The prefix ends with a separator when a segment was removed or when the scope ends with one. A relative host scope MUST first project through the Workspace path rule. Other schemes MUST project with the text-only projection that `read` applies to that scheme.

#### Scenario: Prefix of a glob scope is the matched identity

- **WHEN** the `search` group allows `literal: "/home/u/repo/src/"` on `scopes` and a scope is `/home/u/repo/src/**/*.ts`
- **THEN** the call is admitted for that scope
- **AND** the clause saw `/home/u/repo/src/` and never saw a glob operator

#### Scenario: A Knowledge scope matches on its logical identity

- **WHEN** a clause allows `kb://<id>/notes/` and the scope is `kb://<id>/notes/**`
- **THEN** the call is admitted
- **AND** no host path or configured root entered policy matching

### Requirement: Bare and Chat scopes are admitted on their own text

A bare `kb://`, `skill://`, `chat://`, or `artifact://` scope MUST project to that exact text. A Chat scope with a date selector MUST project without the selector. The recorded call decision MUST be the first rejection in scope order, or the allow of the last scope.

#### Scenario: A bare Knowledge scope matches its own text

- **WHEN** the only `search` allow is `literal: "kb://"` on `scopes` and the scope is `kb://`
- **THEN** the call is admitted

#### Scenario: A Chat date window is admitted as its Chat text

- **WHEN** the `search` group allows `literal: "chat://"` and the scope is `chat://:D2026-09`
- **THEN** the call is admitted

### Requirement: Bare multi-item scopes visit items in byte order

A bare `kb://` scope MUST visit Spaces in byte order of the Space identifier. A bare `skill://` scope MUST visit packages in byte order of the package name. A bare `artifact://` scope MUST visit artifacts from the lowest artifact number to the highest.

#### Scenario: Spaces are visited in identifier order

- **WHEN** the owner has Spaces `b1` and `a2` and the scope is `kb://`
- **THEN** the passages of `a2` come before the passages of `b1` in canonical order

### Requirement: Every passage is a locator that the read group admits

Before a corpus item contributes a passage, the tool MUST evaluate the `read` group. The evaluation sets `path` to the canonical locator of the item, under the projection that `read` applies. When the evaluation is not an allow, the item contributes nothing. The tool MUST NOT emit, count, or name that item. A host, Knowledge, or skill walk MUST NOT open that file.

#### Scenario: A read reject hides a file beneath an admitted scope

- **WHEN** the `search` group allows `/home/u/repo/` and the `read` group rejects `regex: "\\.env$"` on `path`
- **THEN** a search over `/home/u/repo/**` never opens `/home/u/repo/.env`
- **AND** the result does not name `.env` and carries no count of refused files
- **AND** the completion audit records one refused file

#### Scenario: A read reject hides a Chat

- **WHEN** the `read` group rejects `literal: "chat://<chatId>"` and a query search over `chat://` ranks that Chat first
- **THEN** the result does not name that Chat

### Requirement: Refused read decisions stay private

A Machine walk opens a file on the Machine under its own authority, and the daemon counts it as examined. The result MUST NOT tell the model how many corpus items the `read` group refused. The completion audit MUST carry that count. An absent `read` group MUST make every corpus item contribute nothing.

#### Scenario: The model sees no refusal count

- **WHEN** the `read` group refuses three files beneath an admitted scope
- **THEN** the result carries no count of refused files
- **AND** the completion audit records three refused files

### Requirement: An exact file scope that read refuses looks missing

When a walked scope has no glob, the tool MUST probe that path first. The `read` group can refuse a path that is one regular file. The scope MUST then report `unavailable` with reason `not_found`, the same outcome as a missing path. The tool MUST walk a directory scope with a `read` check per file and MUST NOT count the directory as a refused file.

#### Scenario: A refused exact path looks missing

- **WHEN** the `read` group rejects `/home/u/.ssh/` and a scope is `/home/u/.ssh/id_ed25519`
- **THEN** the scope reports `unavailable` with reason `not_found`
- **AND** the result is identical for `/home/u/.ssh/absent`

#### Scenario: A refused directory scope is still walked

- **WHEN** the `read` group allows `literal: "/home/u/repo/"` and a scope is `/home/u/repo`
- **THEN** the tool walks that directory
- **AND** a file beneath it contributes a passage
- **AND** the completion audit counts no refused file for the directory

### Requirement: A passage locator is a valid read argument

Unless protected-key replacement changes it, each passage locator MUST be the canonical item locator plus `:L<start>-<end>`, a one-based inclusive line range. That value MUST be a valid `read` argument. Admission MUST use the canonical identity before replacement. `kb://` and `skill://` segments MUST use the canonical formatter of their scheme. A locator MUST NOT carry a configured root or a Machine host path.

#### Scenario: A passage locator is a valid read argument

- **WHEN** line 12 of `kb://<id>/notes/a.md` matches
- **THEN** the passage locator is `kb://<id>/notes/a.md:L11-13`
- **AND** a `read` of that locator shows lines 11 to 13 in its window

#### Scenario: A Knowledge file named with an asterisk returns as a scope

- **WHEN** line 3 of the Knowledge file `notes/a*.md` matches
- **THEN** the passage locator is `kb://<id>/notes/a*.md:L2-4`
- **AND** `kb://<id>/notes/a%2A.md` as a later scope searches that one file

#### Scenario: Another owner's Space is not found

- **WHEN** a scope names a Space that belongs to another owner
- **THEN** that scope reports `unavailable` with reason `knowledge_space_not_found`
- **AND** no directory of that Space is probed

### Requirement: Each notice appears once in a result

A result with at least one `kb://` passage MUST carry the closed Knowledge untrusted-content notice once. A result with at least one `chat://` corpus item MUST carry the closed untrusted-history notice once. A result MUST NOT repeat a notice for each corpus item. A result without such an item MUST NOT carry that notice.

#### Scenario: Thirty Chats carry one notice

- **WHEN** a query search returns 30 Chat corpus items
- **THEN** the result carries the untrusted-history notice once

#### Scenario: A mixed result carries both notices

- **WHEN** a result holds one `kb://` passage and one `chat://` passage
- **THEN** the result carries the Knowledge notice and the untrusted-history notice, each once

#### Scenario: A file-only result carries no notice

- **WHEN** every passage of a result comes from a Machine path
- **THEN** the result carries no notice

### Requirement: A result lists corpus items with their passages

A successful result MUST carry `results`, a list of corpus items. Each corpus item MUST carry its `locator`, its `kind`, an optional `title`, and its `passages`. Each passage MUST carry `locator` and `content`. A pattern search passage MUST also carry `matches`. The `kind` values are `file`, `knowledge`, `skill`, `chat`, and `artifact`.

#### Scenario: A file corpus item groups its passages

- **WHEN** lines 4 and 90 of `machine://devl/repo/a.ts` match
- **THEN** one corpus item with `kind: "file"` carries both passages

#### Scenario: A Chat corpus item carries its title

- **WHEN** a Chat titled `Endesa tariffs` matches a query
- **THEN** its corpus item carries `kind: "chat"`, `title: "Endesa tariffs"`, and the Chat locator

### Requirement: Each scope reports its scope outcome

A successful result MUST carry `scopes`, one entry per submitted scope in scope order, with its outcome. Expansions of a bare scope MUST fold into the entry of that scope. A pattern search outcome is `complete`, `indexed`, `stopped`, or `unavailable`. A query search outcome is `full`, `degraded`, or `unavailable`. An `unavailable` entry MUST carry a reason code. A `stopped` entry MUST name the stop.

#### Scenario: A sleeping laptop does not hide the Chats

- **WHEN** a pattern search names `chat://` and `machine://laptop/notes`, and that Machine is unreachable
- **THEN** the result holds the Chat corpus items
- **AND** `machine://laptop/notes` reports `unavailable` with reason `machine_unavailable`
- **AND** the result carries `complete: false`

### Requirement: A scope failure is reported for that scope

An adapter failure MUST give that scope the `unavailable` outcome with the failure code as reason. The other scopes MUST still run. A pattern search with an `unavailable` scope MUST carry `complete: false`. Failures of input, grammar, mode, or admission MUST still fail the whole call.

#### Scenario: An unknown Machine fails only its scope

- **WHEN** a scope names a Machine that is not configured and a second scope names `kb://`
- **THEN** the first scope reports `unavailable` with the Machine not-found reason that `read` uses
- **AND** the `kb://` scope is searched

### Requirement: Host and Machine scopes run on a Machine daemon

A host scope MUST run on the current Machine through the `fs.grep` protocol method, as a `machine://` scope on that Machine. A `machine://` scope MUST run on the named Machine through `fs.grep`. The daemon MUST resolve the prefix through its registered roots and return `path_not_registered` outside them. The API MUST NOT walk a host scope in process.

#### Scenario: Machine search runs on the Machine

- **WHEN** a scope is `machine://build/srv/app/**/*.go`
- **THEN** the daemon on `build` does the walk and the match
- **AND** each passage locator starts with `machine://build/`

#### Scenario: Machine prefix outside the roots

- **WHEN** a scope is `machine://build/**` and `/` is not a registered root
- **THEN** that scope reports `unavailable` with reason `path_not_registered`
- **AND** the daemon opens no file

#### Scenario: A host scope runs through the host Machine daemon

- **WHEN** the current Machine is the host Machine `devl` and a scope is `/srv/data/**`
- **THEN** the `devl` Machine daemon does the walk and the match
- **AND** each passage locator starts with `machine://devl/`

### Requirement: An unusable Machine gives a Machine failure reason

An unreachable or unknown Machine MUST give the Machine failure reason that `read` uses. A daemon without the `fs.grep` method MUST give the Machine unusable reason. A daemon that refuses the request parameters MUST also give the Machine unusable reason.

#### Scenario: Host scope without an executor

- **WHEN** a scope is `/srv/data/**` and the current Machine `devl` is unreachable
- **THEN** that scope reports `unavailable` with reason `machine_unavailable`
- **AND** no directory is walked in the worker process

#### Scenario: A daemon that refuses the request is unusable

- **WHEN** a daemon answers an `fs.grep` request with an invalid-parameters error
- **THEN** that scope reports the Machine unusable reason, not `invalid_input`

### Requirement: The fs.grep request carries the bounds left for the call

The `fs.grep` request MUST carry the file, entry, byte, and file-size operator bounds left for the call. An unset bound MUST travel as `null` and stay unset. The daemon MUST stay inside each bound. The lower-level `SearchFiles` RPC MUST batch each response by the smaller of two limits: the file bound left and the page file limit. Without a file bound, the page file limit alone MUST apply.

#### Scenario: Budgets span Machines

- **WHEN** `tools.search.maxBytesRead` is 32 MiB, two Machine scopes are submitted, and the first consumed 30 MiB
- **THEN** the second request carries a 2 MiB byte bound

#### Scenario: An unset bound travels as null

- **WHEN** `tools.search` sets no bound and a scope is `machine://build/srv/**`
- **THEN** the request carries `null` for the file, entry, byte, and file-size bounds
- **AND** the call has no file, entry, byte, or file-size operator bound
- **AND** each `SearchFiles` response still uses the page's file limit

### Requirement: The fs.grep request carries progress and time

The request MUST carry whether the call progressed, and the response MUST carry whether the daemon walk progressed. The request MUST give the daemon nine tenths of the time left to the call deadline. The API MUST stop the request at the call deadline.

#### Scenario: The daemon answers before the API deadline

- **WHEN** 20 seconds remain to the call deadline at a request
- **THEN** the request gives the daemon 18 seconds

### Requirement: Machine pages advance by daemon position

The daemon MUST return passages, excluded directories, and an unfinished file as paths relative to its display prefix. The request MUST carry a page budget that fits one protocol message. The API MUST ask for the next response after the daemon position of the previous response. It MUST continue until the scope ends, the call stops, or the artifact bound cuts a page. The API MUST apply the `read` group to each returned path before the result names it.

#### Scenario: A dropped Machine passage never names the cursor

- **WHEN** the last passage of the daemon belongs to a file that the `read` group refuses
- **THEN** the next `fs.grep` request resumes after the daemon position of that response
- **AND** the refused path is not in the result

### Requirement: Knowledge scopes fail closed

A `kb://` scope on a process without a configured Knowledge root MUST report `unavailable` with reason `knowledge_space_unavailable`. A bare `kb://` scope for an owner with zero Spaces MUST report `unavailable` with reason `knowledge_space_not_configured`. A bare `kb://` scope MUST check access to each Space again before the walk enters it.

#### Scenario: Knowledge scope without a root

- **WHEN** a scope is `kb://<id>/notes/**` and the worker has no configured Knowledge root
- **THEN** that scope reports `unavailable` with reason `knowledge_space_unavailable`

#### Scenario: An owner without Spaces

- **WHEN** the owner has no Knowledge Space and the scope is `kb://`
- **THEN** that scope reports `unavailable` with reason `knowledge_space_not_configured`

### Requirement: Skill scopes fail closed

A bare `skill://` scope on a Chat with no effective skill source names zero packages: it gives no passage and the outcome `complete`. A `skill://<name>` scope there MUST report `unavailable` with reason `not_found`, as `read` does. A `skill://` scope with no catalog snapshot MUST report `unavailable` with reason `skill_catalog_unavailable`.

#### Scenario: Skill scope without a source

- **WHEN** a scope is a bare `skill://` and the Chat has no effective skill source
- **THEN** the result holds no passage for that scope and the scope reports `complete`

#### Scenario: Named skill scope without a source

- **WHEN** a scope is `skill://reviewer` and the Chat has no effective skill source
- **THEN** that scope reports `unavailable` with reason `not_found`

#### Scenario: Named skill scope without a catalog snapshot

- **WHEN** a scope is `skill://reviewer` and the catalog snapshot of the Chat is not available
- **THEN** that scope reports `unavailable` with reason `skill_catalog_unavailable`

### Requirement: A pattern search runs its scopes in scope order

A pattern search MUST run its scopes one after another in scope order. The global bounds and the call deadline MUST apply across all scopes in that order. A scope MUST NOT start before the scope before it ends or stops.

#### Scenario: The stop point is the same on each run

- **WHEN** one pattern search over two Machine scopes stops at the file bound in the second scope
- **THEN** a second run of the same call over the same files stops at the same file

### Requirement: A query search runs its scopes concurrently

A query search MUST start all its scopes at the same time under the call deadline. A scope that does not answer before the call deadline MUST report `unavailable` with reason `deadline`. A late scope MUST NOT delay the result of the other scopes past the call deadline.

#### Scenario: A slow scope does not starve the others

- **WHEN** a query search names `chat://` and a second query scope that does not answer before the call deadline
- **THEN** the result holds the Chat corpus items
- **AND** the second scope reports `unavailable` with reason `deadline`

### Requirement: A query search claims no completeness

A query search result MUST NOT carry `complete`. A Chat scope MUST report `degraded` when a ranking leg fails, such as a failed embedding call, and `full` when every configured leg answers. The embedding call MUST use a budget of 10 seconds.

#### Scenario: A failed embedding call is degraded

- **WHEN** the query embedding request fails or exceeds 10 seconds
- **THEN** the `chat://` scope reports `degraded`
- **AND** the result still holds the lexical and trigram matches

#### Scenario: No embedding model is full

- **WHEN** no embedding model is configured for chat search and the lexical legs answer
- **THEN** the `chat://` scope reports `full`

### Requirement: An empty query search does not claim absence

A query search with no corpus item MUST carry this fixed line: `No ranked match. A query search does not prove absence; use a pattern search to check exact text.` A pattern search MUST NOT carry that line.

#### Scenario: An empty query result names the pattern search

- **WHEN** a query search over `chat://` ranks no Chat
- **THEN** the result holds no corpus item and carries the fixed line

### Requirement: A query search merges scopes by reciprocal rank fusion

Each query adapter MUST return its corpus items in rank order without scores. The tool MUST merge the lists of several scopes by reciprocal rank fusion with recorded constants. Ties MUST keep scope order. The result and the artifact MUST NOT expose a score.

#### Scenario: One scope keeps its own order

- **WHEN** a query search names one Chat scope
- **THEN** the result follows the rank order of the chat search path

#### Scenario: No score reaches the model

- **WHEN** a query search returns corpus items from two scopes
- **THEN** no result field or artifact line holds a rank score

### Requirement: Walk order is depth-first in byte order

The walk MUST visit each directory depth-first. In one directory, the walk MUST order entries by name in byte order. The walk MUST visit a file before it enters a directory of a later name. This traversal order is the canonical order of the call.

#### Scenario: A file comes before a later directory

- **WHEN** a directory holds the file `a.ts` and the directory `b/`
- **THEN** the walk examines `a.ts` before any file beneath `b/`

### Requirement: Host, Machine, and Knowledge walks follow no link

A host, Machine, or Knowledge walk MUST NOT follow a symbolic link. A skill walk MUST follow the agent-skills link semantics, under the same bounds and deadline. A skill walk MUST NOT enter a directory whose canonical identity is already on the current path. It MUST count such a directory, and a link that the operating system reports as a loop, as a `link` skip.

#### Scenario: Host link is not followed

- **WHEN** `/home/u/repo/link` is a symbolic link to `/etc` and a scope is `/home/u/repo/**`
- **THEN** the walk examines no file below `/etc`

#### Scenario: Skill link loop is skipped

- **WHEN** a package holds `loop -> .`
- **THEN** the walk does not enter `loop`
- **AND** the tool searches the entries after `loop` in the package

#### Scenario: Skill package link is followed

- **WHEN** a skill source holds a child link to a package directory
- **THEN** a bare `skill://` scope searches that package

### Requirement: Host and Machine walks apply the walk policy

A host or Machine walk MUST include hidden entries. It MUST NOT enter a fixed infrastructure directory, and it MUST apply the ignore files that the walk policy defines. A scope that names one exact file MUST search that file, as the walk policy states.

#### Scenario: gitignored directory is not entered

- **WHEN** `/home/u/repo/.gitignore` names `node_modules/` and a scope is `/home/u/repo/**`
- **THEN** the walk examines no file below `node_modules`

#### Scenario: Explicit gitignored file is searched

- **WHEN** a scope is `/home/u/repo/dist/app.js` and `dist/` is gitignored
- **THEN** the tool searches that file

#### Scenario: The Git directory is never entered

- **WHEN** a scope is `/home/u/repo/**` and `.git/config` contains a match
- **THEN** no passage names `.git/config`

#### Scenario: The jj directory is never entered

- **WHEN** a scope is `/home/u/repo/**` and `.jj/repo/hidden.md` contains a match
- **THEN** no passage names `.jj/repo/hidden.md`

#### Scenario: A vendored dependency tree is never entered

- **WHEN** a scope is `machine://build/srv/app` and `node_modules/x/README.md` contains a match
- **THEN** no passage names `node_modules/x/README.md`
- **AND** `ignored` names no locator below `node_modules`

#### Scenario: Hidden file is searched

- **WHEN** a scope is `/home/u/repo/**` and `.editorconfig` contains a match
- **THEN** a passage names `.editorconfig`

### Requirement: Knowledge walks keep the Knowledge filesystem rules

A Knowledge walk MUST include hidden entries and MUST NOT enter a directory named `.git`. It MUST apply no ignore file. It MUST refuse a symbolic link at every component, and the path MUST stay in the resolved Space.

#### Scenario: A Knowledge Git directory is not entered

- **WHEN** a Space holds `.git/HEAD` with a match
- **THEN** no passage names `.git/HEAD`

### Requirement: Each line is matched with a one-line window

The tool MUST split each file into logical lines with the native `read` line rules. LF ends a line, CRLF is one delimiter, a lone CR stays text, and a terminal delimiter makes no phantom line. The tool MUST test each line unanchored against every pattern. A matched line MUST give a window of that line plus at most one line on each side, clipped at the file ends.

#### Scenario: Window is clipped at the file start

- **WHEN** line 1 matches in a file of 10 lines
- **THEN** the passage is `:1-2` with `matches: [1]`

#### Scenario: Case is ignored on request in a file

- **WHEN** `ignoreCase` is `true` and a pattern is `todo`
- **THEN** a line that contains `TODO` matches

### Requirement: Touching windows merge into bounded passages

Windows in one file that overlap or touch MUST merge into one passage. A passage MUST span at most 2,000 lines. The tool MUST divide a longer interval into adjacent passages. Each cut falls after the last matched line in the first 2,000 lines of the rest. A rest with no matched line is dropped.

#### Scenario: Touching windows merge

- **WHEN** lines 4 and 6 match in one file
- **THEN** one passage `:3-7` is returned with `matches: [4, 6]`

#### Scenario: A long merged interval is partitioned

- **WHEN** every line of a 4,500-line file matches
- **THEN** the file yields passages `:1-2000`, `:2001-4000`, and `:4001-4500`

#### Scenario: A trailing context line is dropped by the cut

- **WHEN** lines 1 to 2,000 of a file match and line 2,001 is only context
- **THEN** the file yields one passage `:1-2000`

### Requirement: Passage content uses line prefixes and cuts long lines

`content` MUST hold the window lines with the one-based `N:` prefix. The tool MUST cut a line longer than 512 UTF-16 code units at 512 units and end it with `…`. `matches` MUST list the one-based numbers of the matched lines. The tool MUST NOT report match columns, scores, or counts beyond `matches`.

#### Scenario: Long line is cut

- **WHEN** a matched line is 900 code units long
- **THEN** the emitted line is 512 code units followed by `…`
- **AND** the locator still addresses the full source line

### Requirement: The search deadline derives from the tool call timeout

The search MUST stop at its call deadline. The outer tool deadline is the call start plus the tool call timeout. The call deadline is that deadline minus a margin. The margin is the larger of 5 seconds and one tenth of the timeout, but at most half of it. Without a timeout in the call context, the timeout MUST be `tools.callTimeoutSeconds`.

#### Scenario: The default timeout leaves a margin

- **WHEN** `tools.callTimeoutSeconds` is 120, the walk does not end, and no rank model is configured
- **THEN** the walk stops 108 seconds after the call starts
- **AND** the tool returns its passages and a `deadline` warning, not a `timeout` error

#### Scenario: A longer timeout gives a longer walk

- **WHEN** `tools.callTimeoutSeconds` is 300
- **THEN** the call deadline is 270 seconds after the call starts

#### Scenario: A short timeout keeps half of it for the walk

- **WHEN** `tools.callTimeoutSeconds` is 6
- **THEN** the call deadline is 3 seconds after the call starts

#### Scenario: A call without a timeout in its context uses the configured timeout

- **WHEN** a search call has no timeout in its context and `tools.callTimeoutSeconds` is 120
- **THEN** the call deadline is 108 seconds after the call starts

### Requirement: The call deadline keeps found passages

At the call deadline, a pattern search result MUST carry the passages found so far, `complete: false`, and a `deadline` warning. A configured rank call MUST use only the time before the outer tool deadline. When that deadline elapses, the runner timeout observation MUST apply instead of a rank-failure line.

#### Scenario: A deadline with no match stays incomplete

- **WHEN** the call deadline stops the walk before any line matches
- **THEN** the result is `results: []` with `complete: false` and a `deadline` warning

#### Scenario: A rank call cannot consume a fresh tool timeout

- **WHEN** the walk stops at 108 seconds and its rank request outlives the 120-second outer deadline
- **THEN** the request aborts and the tool returns the runner's timeout observation
- **AND** the result does not report ordinary rank unavailability

### Requirement: Reads run concurrently and keep canonical order

The walk MUST NOT have more than 8 files open for a match at the same time, or more than a configured file bound leaves. When more candidates wait, the walk MUST keep 8 files open, or as many as that bound leaves. The walk, each bound, each skip count, and each excluded directory MUST take effect in canonical order. A file opened ahead of a stop MUST NOT count as reached.

#### Scenario: Eight reads are in flight

- **WHEN** a scope holds 20 candidates and each read waits until the test releases it
- **THEN** 8 reads are in flight at the same time, and no more

#### Scenario: A later file that ends first keeps its place

- **WHEN** `b.ts` ends before `a.ts` and both files match
- **THEN** the passages of `a.ts` come before the passages of `b.ts`

#### Scenario: A stop discards files opened ahead

- **WHEN** the call deadline stops the walk after `c.ts` and the walk has opened `d.ts` to `h.ts` ahead
- **THEN** the result holds no passage of `d.ts` to `h.ts`
- **AND** the result does not count `d.ts` to `h.ts` as examined

#### Scenario: Read-ahead does not exceed the file bound

- **WHEN** `tools.search.maxFilesExamined` is 3
- **THEN** the walk opens no more than 3 files for a match in the call

#### Scenario: Files before an entry bound are still searched

- **WHEN** the entry bound trips while three earlier candidates are open
- **THEN** the walk takes those three files before it stops
- **AND** the result holds the passages of those three files, if any

#### Scenario: A read refusal counts only for a taken file

- **WHEN** the `read` group refuses a file that the walk admitted ahead, and the call deadline stops the walk before it takes that file
- **THEN** the completion audit does not count that refusal

#### Scenario: A ranked order leaves the walk effects in canonical order

- **WHEN** a rank puts the last of 30 runs first and a bound stops the walk after the 30th run
- **THEN** the bound, the skip counts, and the excluded directories match the same walk without a rank
- **AND** the inline part and the artifact follow the ranked order

### Requirement: Pattern search passages follow scope order and walk order

A pattern search MUST order passages by resolved scope ordinal, then by the canonical order of its scope, then by passage start line. The inline part and the artifact MUST use this one order unless a ranked order applies.

#### Scenario: A later file that ends first keeps its place in the artifact

- **WHEN** `b.ts` ends before `a.ts`, both files match, and the result has an artifact
- **THEN** the passages of `a.ts` come before the passages of `b.ts` in the artifact

#### Scenario: No rerank model keeps the walk order

- **WHEN** `tools.search.rerank` is absent and 30 files match
- **THEN** the passages follow the scope ordinal, the canonical order of the walk, and the passage start line

### Requirement: A ranked order moves whole runs

A run is the passages of one corpus item from one scope. When `tools.search.rerank.model` names a model and the result does not fit the inline part, the tool MUST rank whole runs. The passages of one run MUST keep their order, and a run MUST stay contiguous. The inline part, the artifact text, and the artifact findings MUST use the one ranked order.

#### Scenario: Ranked runs keep their passages together

- **WHEN** a walk gives two passages each for `a.ts`, `b.ts`, and `c.ts`, and the rank puts `c.ts` first
- **THEN** the two passages of `c.ts` come first and stay together
- **AND** the passages of `a.ts` and `b.ts` follow in that order

### Requirement: A run gives at most 20 passages

A corpus item can have more than 20 passages in one run. It MUST then give its first 20 in canonical order, in the inline part and in the artifact. Its twentieth passage MUST carry `truncated: true`. A `read` of the item reaches the passages after the twentieth.

#### Scenario: Twenty-first passage is marked

- **WHEN** one file holds 25 passages
- **THEN** the result holds its first 20, and the twentieth carries `truncated: true`
- **AND** the artifact holds no twenty-first passage of that file

### Requirement: The inline part is the head of the result

The inline part MUST hold whole passages in result order while the next one fits. It MUST hold at most `limit` corpus items. Its rendered text MUST stay at or below 15,000 UTF-16 code units, each line included. When the first passage does not fit, the tool MUST cut it at a line boundary and mark it `cut: true`. Without an artifact, a left-out line MUST count what the inline part does not hold.

#### Scenario: The budget ends the inline part early

- **WHEN** the eleventh passage does not fit in 15,000 code units
- **THEN** the inline part holds ten passages
- **AND** the artifact holds the eleventh passage and every later passage

#### Scenario: A cut first passage continues in the artifact

- **WHEN** the first passage does not fit and the tool cuts it at line 40
- **THEN** the inline part holds that passage up to line 40
- **AND** the artifact holds the whole passage

#### Scenario: No match

- **WHEN** no line in an admitted file matches and no bound or deadline stops the walk
- **THEN** the result is `results: []`, `complete: true`, and no artifact
- **AND** `warnings` still reports skipped files

### Requirement: The remainder line names the next corpus items

When the artifact holds passages after the inline part, the result MUST carry one remainder line. The line MUST give the count of corpus items and passages after the inline part. It MUST name at most ten of the next corpus items, each with its line range in the artifact.

#### Scenario: The next files are named with their ranges

- **WHEN** the inline part holds 20 files and the artifact holds 140 more files with 610 passages
- **THEN** the remainder line counts 140 corpus items and 610 passages
- **AND** it names the next ten files, each with its `artifact://search-<n>:L<a>-<b>` range

### Requirement: The rank makes one card for each run

The tool MUST make one card for each run and send each card to the rank call. A decision model MUST judge only the cards within the call bound of the decision lane. A card MUST hold an item excerpt and up to three passage-line excerpts within 384 UTF-16 code units. The item excerpt is a path or a Chat title. Keys MUST use `p<index>` with canonical zero-based indices padded to the width of the last index.

#### Scenario: A refused file supplies no card

- **WHEN** a host walk and a `kb://space/app` walk each match one file that the `read` group refuses
- **THEN** the cards hold runs of admitted files only
- **AND** the refused paths appear in no card and in no passage of the result

#### Scenario: A card holds the path and three matching lines

- **WHEN** a file run holds six matching lines of under 100 units each and its path is 40 code units long
- **THEN** its card holds the path and the first three matching lines
- **AND** the card stays at or below 384 UTF-16 code units

#### Scenario: A walk has more runs than the call bound

- **WHEN** a walk with 300 file runs ranks through a decision model
- **THEN** the rank call receives 300 cards and judges the first 256
- **AND** the other 44 runs follow the judged runs in canonical order

### Requirement: Card excerpts change no stored passage

A card excerpt cut MUST NOT change a stored passage. The protected-key presentation exception MUST still apply. When a path exceeds the card bound, the card MUST use a bounded path excerpt. The result MUST keep the full path except for protected-key replacement.

#### Scenario: A path exceeds the card bound

- **WHEN** an admitted path exceeds 384 UTF-16 units
- **THEN** its card uses a bounded path excerpt and the result keeps the full path except for required protected-key replacement

### Requirement: The rank criterion is the objective, the patterns, or the query

A pattern search judge MUST use the `objective` of the call when present. Without `objective`, it MUST use the `patterns`, joined by `" | "`. A query search judge MUST use the `query`.

#### Scenario: A search without an objective uses its patterns

- **WHEN** a call supplies `patterns: ["set_config", "current_setting"]` and no objective
- **THEN** the judge state carries `query: "set_config | current_setting"`
- **AND** the judge uses that query as its criterion

#### Scenario: A query search judges against its query

- **WHEN** a query search with `query: "electricity pricing"` overfills the inline part and a rerank model is configured
- **THEN** the judge uses `electricity pricing` as its criterion

### Requirement: A ranked order sorts the judged runs and changes nothing else

The tool MUST sort the judged runs by score, strongest first. A tie and an unjudged run MUST keep the canonical order. The tool MUST NOT change a match, a count, a warning, a bound, the stop, a scope outcome, or an admission. A run MUST keep exactly one `## <locator>` line. The protected-key presentation exception MUST keep the matches.

#### Scenario: Thirty files put three implementations first

- **WHEN** a walk over `/srv/app` gives 30 file runs, and three implementations score 0.9 while the other 27 runs score 0.05
- **THEN** the three implementations come first in the artifact and in the inline part
- **AND** the other 27 runs follow in the canonical order

#### Scenario: Equal scores keep the walk order

- **WHEN** two file runs both score 0.4
- **THEN** the run with the earlier canonical position comes first

#### Scenario: The stop and the counts do not change

- **WHEN** `tools.search.maxFilesExamined` stops a walk at 5,000 files and the rank reorders its runs
- **THEN** the result carries `complete: false` and the same file bound warning
- **AND** the result counts the same passages and skips as the same walk without a rank

#### Scenario: One heading for one run

- **WHEN** a run of `c.ts` holds three passages in one scope and the rank moves it first
- **THEN** its three passages follow one `## c.ts` line
- **AND** no other `## c.ts` line appears in the text

### Requirement: Ranking runs only when the model cannot see the whole result

A result fits the inline part when it holds at most `limit` corpus items and its text stays at or below 15,000 UTF-16 code units. The tool MUST NOT call the decision model when the whole result fits or no run exists. The tool MUST NOT impose another minimum number of runs.

#### Scenario: A small result costs nothing

- **WHEN** three files match, one run each, and the text stays under 15,000 units
- **THEN** the text follows the canonical order
- **AND** the tool makes no decision call and the result carries no `display.rerank`

#### Scenario: An empty result needs no judgment

- **WHEN** a walk returns no file runs
- **THEN** it makes no decision call and stores neither `ranking` nor `display.rerank`

#### Scenario: Two long runs are ranked

- **WHEN** two file runs overfill the inline part and `tools.search.rerank.model` names a model
- **THEN** the tool makes one decision call for the two cards
- **AND** the text follows the ranked order

### Requirement: A ranking failure keeps the prior order and says so

When no card receives an answer, the tool MUST keep the canonical or fused order and store `ranking: "unavailable"` without `display.rerank`. The outer timeout and a cancellation MUST take precedence. On partial success, judged runs MUST precede unjudged runs in prior order, without the `ranking` field. `tool-result-rendering` specifies the failure line.

#### Scenario: An unreachable endpoint keeps the walk order

- **WHEN** the decision endpoint refuses every request of a 30-run call
- **THEN** the text follows the canonical order
- **AND** the output carries `ranking: "unavailable"` and no `display.rerank`
- **AND** `complete`, `warnings`, and the counts are unchanged

#### Scenario: A partial answer ranks the judged runs

- **WHEN** one request of a 40-card call fails and the other cards carry scores
- **THEN** the judged runs sort by score and the unjudged runs follow in the canonical order
- **AND** the output carries no `ranking` field

### Requirement: The tool is advertised whenever it is offered

The candidate resolver MUST admit `search` when it is offered. `search` is not offered when `tools.permissions.search` is `false` or when its group has a whole-tool reject. Without `machines.default`, a host or `machine://` scope MUST report `unavailable` with reason `machine_unavailable`, and other scopes MUST still run. The packaged description MUST be a complete template under the tool-prompt-templates rules.

#### Scenario: An offered search is advertised

- **WHEN** `search` is not denied and `machines.default` is `devl`
- **THEN** `search` is advertised

#### Scenario: Search without a default Machine still searches Chats and Knowledge

- **WHEN** a Knowledge root is configured and `machines.default` is absent
- **THEN** startup succeeds and `search` is offered
- **AND** a `kb://` or `chat://` scope is searched, and a host scope reports `unavailable` with reason `machine_unavailable`

### Requirement: A walk ends at its end, a bound, or the deadline

A pattern search MUST continue until it reaches the end of the last scope, a configured bound, the artifact bound, or the call deadline. A full inline part MUST NOT stop it. When a bound or the deadline stops it, the result MUST carry `complete: false` and a `warnings` entry that names the stop. A result MUST NOT carry a cursor.

#### Scenario: A full inline part does not stop the walk

- **WHEN** the first 20 files fill the inline part and the scope holds 300 more matching files
- **THEN** the walk examines all 300 files
- **AND** the artifact holds their passages

#### Scenario: The artifact bound stops the walk

- **WHEN** the passages of a walk reach `tools.artifacts.maxBytes`
- **THEN** the walk stops with `complete: false` and an `artifact_bound` warning

#### Scenario: File bound stops the walk

- **WHEN** `tools.search.maxFilesExamined` is 5,000, a scope holds 6,000 candidate files, and the first 5,000 give no match
- **THEN** the walk stops at 5,000 examined files
- **AND** the result carries `complete: false` and a `warnings` entry that names the file bound

#### Scenario: A bound before the first match leaves an empty result

- **WHEN** the configured entry bound stops the walk before any passage
- **THEN** the result carries `results: []`, `complete: false`, and the entry bound warning

#### Scenario: Deadline returns a partial result

- **WHEN** the walk reaches the call deadline after it found three passages
- **THEN** the result carries those three passages, `complete: false`, and a `deadline` entry

#### Scenario: Oversized file is skipped and counted

- **WHEN** `tools.search.maxFileBytes` is 1 MiB and a candidate is 2 MiB
- **THEN** it contributes no passage
- **AND** `warnings` counts one oversized skip

#### Scenario: A stopped walk returns no cursor

- **WHEN** the configured file bound stops the walk
- **THEN** the result carries `complete: false` and a `file_bound` warning
- **AND** the result carries no `cursor`

### Requirement: Operator bounds limit a pattern search walk only when configured

The walk MUST apply a file, entry, byte, or file-size bound only when the
`tools.search` configuration object sets it. An unset bound MUST NOT stop the
walk. `maxFilesExamined` bounds the files that the walk takes for a match.
`maxEntriesListed` bounds the directory entries that the walk lists. Each
bound applies across every scope of one call.

#### Scenario: A default walk has no count bound

- **WHEN** the `tools.search` configuration object is absent and a scope holds 30,000 text files of 300 MiB in total
- **THEN** the walk examines every file if the call deadline allows it
- **AND** the result carries no `file_bound`, `entry_bound`, or `byte_bound` warning

#### Scenario: A configured file bound stops the walk early

- **WHEN** `tools.search.maxFilesExamined` is 3 and a scope holds 10 files with no match
- **THEN** the walk takes 3 files and stops with a `file_bound` warning and `complete: false`

### Requirement: Byte bounds count the bytes that the walk takes

`maxBytesRead` MUST count the bytes of each file that the walk takes in
canonical order. It MUST also count the bytes that the walk read so far of the
file that it waits on. Bytes of any other file that the walk read ahead MUST NOT count. The
walk MUST stop when the count reaches `maxBytesRead`. `maxFileBytes` MUST skip
a regular file as `oversized` when its size, or the bytes that the walk reads
from it, exceed the bound.

#### Scenario: A configured byte bound stops the walk

- **WHEN** `tools.search.maxBytesRead` is 10 MiB and a scope holds 50 text files of 1 MiB each with no match
- **THEN** the walk takes 10 files and stops with a `byte_bound` warning and `complete: false`

#### Scenario: A file that grows past the file-size bound is skipped

- **WHEN** `tools.search.maxFileBytes` is 1 MiB and a file is 900 KiB when the walk opens it and 2 MiB when the walk reads it
- **THEN** the file contributes no passage
- **AND** `warnings` counts one oversized skip

#### Scenario: A byte bound in the first file skips it

- **WHEN** `tools.search.maxBytesRead` is 10 MiB and the first file of a scope is a 50 MiB text log with no match
- **THEN** the result names that log in `unfinishedFile` and carries a `byte_bound` warning
- **AND** the result holds no passage of that log

### Requirement: A file is searched as a stream

The walk MUST search a regular file of any size when `maxFileBytes` is not
set. The walk MUST keep the passages of a file until it reaches the end of
that file. The file then gives its passages to the result. A skip that the
walk finds after a match MUST drop each passage of that file.

#### Scenario: A large log is searched

- **WHEN** no bound is configured and the last line of a 200 MiB text log matches
- **THEN** the result holds a passage of that line

#### Scenario: A late skip drops the passages

- **WHEN** line 10 of a file matches and a later line of that file is longer than 4 MiB
- **THEN** the file contributes no passage
- **AND** `warnings` counts one oversized skip

#### Scenario: A cut passage longer than a page loses no line

- **WHEN** a passage of a 200 MiB file spans 2,000 long lines, and the inline part cuts it
- **THEN** the artifact holds every line of that passage once
- **AND** no line of that passage is missed or repeated

### Requirement: Excluded directories are reported

The walk MUST record each directory that an ignore rule excludes. It MUST NOT
record a directory that the fixed set names, because the fixed set decides
first and stays silent. It MUST NOT record a directory below an excluded
directory, or an excluded file. When the `read` group admits at least one
recorded locator, the result MUST carry `ignored`. `ignored.count` MUST count
the admitted locators. `ignored.locators` MUST hold the first five of them in
canonical order.

#### Scenario: The model learns which directory to scope

- **WHEN** a search over `/home/u/repo` finds no match and `vendor/` excluded `/home/u/repo/vendor`
- **THEN** `ignored.locators` holds `/home/u/repo/vendor`
- **AND** a later scope of `/home/u/repo/vendor` searches it

#### Scenario: Nested excluded directories are not repeated

- **WHEN** `vendor/` excluded `/home/u/repo/vendor`, and that directory holds another `vendor`
- **THEN** `ignored.count` counts one directory

#### Scenario: A resumed page does not repeat earlier exclusions

- **WHEN** a Machine scope answers in two `fs.grep` responses, and the first response excluded `/srv/app/vendor`
- **THEN** the result counts `/srv/app/vendor` once

#### Scenario: A fixed-set directory is never reported

- **WHEN** `/home/u/repo/.gitignore` names `node_modules/` and a scope is `/home/u/repo/**`
- **THEN** `ignored` neither counts nor names `/home/u/repo/node_modules`
- **AND** the walk examines no file below `/home/u/repo/node_modules`

### Requirement: The excluded-directory report is filtered and bounded

The `read` group MUST admit a directory locator both as written and with a
final separator before the result counts or names it. The walk MUST record at
most 1,000 excluded directories for one call, across every scope. When it
excludes more, `ignored.atLeast` MUST be `true`. The inline part MUST reserve
room for the `ignored`, `unfinishedFile`, remainder, artifact notice, and
`[ranking unavailable; walk order]` lines. This reserve prevents a cut by the
tool loop.

#### Scenario: A refused directory is not named

- **WHEN** an ignore rule excluded `/home/u/repo/secrets` and the `read` group refuses that locator
- **THEN** `ignored` neither counts nor names `/home/u/repo/secrets`

#### Scenario: A reject with a final separator hides the directory

- **WHEN** an ignore rule excluded `/home/u/.ssh` and the `read` group rejects the literal `/home/u/.ssh/`
- **THEN** `ignored` neither counts nor names `/home/u/.ssh`

#### Scenario: Only refused exclusions leave no report

- **WHEN** the only excluded directory is one that the `read` group refuses
- **THEN** the result carries no `ignored` field

#### Scenario: A large exclusion count is a lower bound

- **WHEN** ignore rules exclude 1,500 directories in one call and the `read` group admits each of them
- **THEN** `ignored.count` is 1,000 and `ignored.atLeast` is `true`

#### Scenario: The ranking line has reserved room

- **WHEN** a call stores `ranking: "unavailable"` and its inline part is otherwise full
- **THEN** the inline part holds the `[ranking unavailable; walk order]` line
- **AND** the tool loop does not cut the result

### Requirement: A reported directory locator is a valid scope

Each locator in `ignored.locators` MUST be a search scope that names that one
directory. The tool MUST spell a literal `%`, `*`, `?`, `[`, `]`, `{`, or `}`
in it as `%25`, `%2A`, `%3F`, `%5B`, `%5D`, `%7B`, or `%7D`. These seven
spellings MUST name the literal character in the path part of every scope. The
tool MUST NOT refuse `%5B`, `%5D`, `%7B`, or `%7D` as glob operators.

#### Scenario: A reported directory with brackets can be scoped

- **WHEN** `vendor/` excluded `/home/u/repo/app/[id]/vendor`
- **THEN** `ignored.locators` holds `/home/u/repo/app/%5Bid%5D/vendor`
- **AND** a later scope of that locator searches that directory

#### Scenario: A reported directory with a percent sign can be scoped

- **WHEN** `vendor/` excluded `/home/u/repo/100%41/vendor`
- **THEN** `ignored.locators` holds `/home/u/repo/100%2541/vendor`
- **AND** a later scope of that locator searches `/home/u/repo/100%41/vendor`

### Requirement: Host scopes decode the literal spellings

In a host scope, the tool MUST decode the seven literal spellings in the
literal prefix in one pass before the probe. It MUST NOT decode another percent
sequence. A Machine scope keeps the full decode of a `machine://` locator.
In both, the `search` group and every all-fields rejection MUST see the prefix
that the walk probes. So an encoded path cannot hide from a reject.

#### Scenario: A host scope with an encoded asterisk names one directory

- **WHEN** a scope is `/home/u/repo/a%2Ab` and `/home/u/repo/a*b` is a directory
- **THEN** the walk searches `/home/u/repo/a*b`

#### Scenario: An encoded bracket does not pass a reject

- **WHEN** the `search` group rejects the literal `/home/u/repo/app/[id]` and a scope is `/home/u/repo/app/%5Bid%5D`
- **THEN** the call is refused

#### Scenario: Another percent sequence stays text

- **WHEN** a scope is `/home/u/repo/100%41`
- **THEN** the tool probes the directory `/home/u/repo/100%41`

#### Scenario: A spelled percent decodes once

- **WHEN** a scope is `/home/u/repo/a%252A`
- **THEN** the tool probes the directory `/home/u/repo/a%2A`

#### Scenario: A Machine scope decodes on both sides

- **WHEN** the `search` group rejects the literal `machine://build/srv/100A` and a scope is `machine://build/srv/100%41`
- **THEN** the call is refused

### Requirement: Unreadable files are skipped and counted

For every scheme, the walk MUST skip a file with a NUL byte in its first 8
KiB. It MUST skip a file that is not valid UTF-8, with an invalid byte at any
offset. It MUST skip a file with a line longer than 4 MiB of UTF-8 bytes as
`oversized`. The result MUST count each skip in a `warnings` entry by kind.

#### Scenario: Binary file is skipped and counted

- **WHEN** a candidate contains a NUL byte in its first 8 KiB
- **THEN** it contributes no passage
- **AND** `warnings` counts one binary skip

#### Scenario: A line longer than 4 MiB skips its file

- **WHEN** no bound is configured and a candidate holds one line of 5 MiB
- **THEN** the file contributes no passage
- **AND** `warnings` counts one oversized skip

#### Scenario: A late invalid byte drops the file

- **WHEN** line 3 of a candidate matches and its byte at offset 900,000 is not valid UTF-8
- **THEN** the file contributes no passage
- **AND** `warnings` counts one `invalid_utf8` skip

### Requirement: Each scope and each expansion takes one ordinal

The ordinal of a scope is its position in the resolved scope list. Submitted
scopes MUST keep their submitted order. A bare `kb://` scope MUST expand in
byte order of the Space identifier. A bare `skill://` scope MUST expand in
byte order of the package name. A bare `artifact://` scope MUST expand from
the lowest artifact number to the highest. Each expansion and each Machine scope MUST
take its own ordinal from one counter.

#### Scenario: Each expansion of a bare scope takes its own ordinal

- **WHEN** `kb://` resolves to Spaces `a` and `b`, and `/home/u/repo/**` follows
- **THEN** the Spaces take ordinals 0 and 1, and the host scope takes ordinal 2
- **AND** the passage order uses those ordinals

### Requirement: A stop inside a file before progress names that file

A call progresses when it emits a passage, or when it finishes an entry. When
the call deadline or a bound stops the walk inside a file before the call
progressed, the result MUST name that file in `unfinishedFile`. After
progress, the result MUST NOT name it. The result MUST NOT name a file that
the `read` group refuses.

#### Scenario: A file larger than the call is named

- **WHEN** a scope starts with a 3 GB log and the call deadline stops the walk in it
- **THEN** the result names that log in `unfinishedFile` with `complete: false`

#### Scenario: A stop after progress names no file

- **WHEN** the call finished 40 files and the call deadline stops the walk in the forty-first
- **THEN** the result carries no `unfinishedFile`

#### Scenario: A refused unfinished file is not named

- **WHEN** the call deadline stops a Machine walk in its first file and the `read` group refuses that file
- **THEN** the result carries no `unfinishedFile`

### Requirement: A Machine response that names an unfinished file is skipped

When a Machine response names an unfinished file, the API MUST ask for the
next response after that file. It MUST NOT open that file again in the call.
The result MUST carry `complete: false`, and it MUST name that file in
`unfinishedFile` when the `read` group admits it.

#### Scenario: A daemon time budget skips one file

- **WHEN** the daemon time budget stops a Machine walk in its first file, before progress
- **THEN** the next `fs.grep` request of the call starts after that file
- **AND** the result names that file in `unfinishedFile` with `complete: false`

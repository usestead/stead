## MODIFIED Requirements

### Requirement: A result that does not fit is stored as an artifact

When a tool result does not fit the inline bound of its tool, the system
MUST store the whole result as an artifact. The inline bound is the result
cap, or the bound that the tool declares. A result that fits MUST NOT create
an artifact, except for the durable settled-job copies specified below.
The tool part MUST store the inline result and the artifact locator. It MUST
NOT store the content after the inline part.

#### Scenario: A large bash output is stored

- **WHEN** a `bash` command prints 3 MB to stdout
- **THEN** the system stores an artifact that holds all 3 MB
- **AND** the tool part holds the inline text and the artifact locator

#### Scenario: A small result creates no artifact

- **WHEN** a `search` call finds 4 passages that fit inline
- **THEN** the system creates no artifact
- **AND** the result names no artifact locator

### Requirement: An artifact needs a way to read it

Except for the durable settled-job copies specified below, the system MUST store an artifact only when the Run can read it. The Run can
read it through `read` when `read` is offered and the `read` group
admits its `artifact://` locator. The Run can also read it when its `bash`
runs on the Stead host and gets host files. Otherwise the
tool MUST return its bounded inline result. The result MUST then state how
many lines, files, or results it left out. Retaining a settled-job copy MUST
NOT itself grant permission to read its artifact or disclose its backing path.
The existing authorized host-file materialization and notice rules still apply.

#### Scenario: A grep-only Run gets no artifact

- **WHEN** `search` is offered, `read` and `bash` are not, and a `search` result does not fit inline
- **THEN** the system stores no artifact
- **AND** the result states how many files it left out

### Requirement: An artifact has a locator scoped to its Chat

Each artifact MUST have the locator `artifact://<toolName>-<n>`. `<toolName>`
is the name of the tool that made it. `<n>` MUST come from one counter for
each Chat. The counter MUST start at 1 and MUST give each artifact a different
number. A part MUST add one path segment, as in `artifact://bash-12/stdout`.
A `bash` artifact MUST always name its parts by stream. Other artifacts with
one part MUST have no part segment. A durable settled daemon-job copy MUST retain both stream parts even when only one stream spills inline.

#### Scenario: Numbers increase across tools

- **WHEN** the first artifact of a Chat comes from `search` and the second comes from `bash`
- **THEN** their locators are `artifact://search-1` and `artifact://bash-2`

#### Scenario: Concurrent calls get different numbers

- **WHEN** two read-only calls in one model step each create an artifact at the same time
- **THEN** the two artifacts have different numbers

#### Scenario: A bash artifact has one part for each stream

- **WHEN** both streams of a `bash` call do not fit inline
- **THEN** the artifact has the parts `artifact://bash-<n>/stdout` and `artifact://bash-<n>/stderr`

#### Scenario: Only stdout spills

- **WHEN** only the stdout of a standalone `ssh://` `bash` call does not fit inline
- **THEN** the artifact has the one part `artifact://bash-<n>/stdout`

### Requirement: An artifact part holds the full text of its source

A `search` or `web_search` artifact MUST begin with the lines that start its
inline text, such as a notice or the `[engine: …]` line. Each passage or
result MUST follow in the text shape of the model, inline ones included. Each
inline passage or result line has the same number in the artifact. A `bash`
part MUST hold the stream as the executor returned it, after redaction. The system MUST store a
JSON result with one member or item on each line.

#### Scenario: Inline lines keep their numbers in the artifact

- **WHEN** a `search` result shows lines 1 to 200 of its text inline
- **THEN** `read("artifact://search-<n>:1-200")` returns the same 200 lines

#### Scenario: A grep artifact is Markdown

- **WHEN** the model reads `artifact://search-<n>:outline`
- **THEN** the result lists one `## <locator>` heading for each file of the artifact

#### Scenario: A long JSON result is read by lines

- **WHEN** an MCP result holds one `text` item of 400 KB and the model reads `artifact://mcp__docs__fetch-<n>:1-200`
- **THEN** the read returns the first numbered lines up to the read bound, the start of the long text value included
- **AND** its continuation line names the next line

### Requirement: One byte bound limits every artifact part

Each artifact part MUST be at most `tools.artifacts.maxBytes` UTF-8 bytes. A
producer that streams MUST stop at that bound and MUST mark its result
incomplete. When a whole result arrives larger than the bound, the system
MUST NOT store it. The tool MUST then return its bounded inline result with
`[full result not stored]`.

#### Scenario: A broad search stops at the bound

- **WHEN** a pattern search walk gives more than 8 MiB of passages under the default bound
- **THEN** the walk stops when the artifact reaches 8 MiB
- **AND** the result carries `complete: false` and an `artifact_bound` warning

#### Scenario: An MCP result above the bound is not stored

- **WHEN** an MCP tool returns 12 MiB of JSON under the default bound
- **THEN** the system stores no artifact
- **AND** the result is the cut inline JSON with `[full result not stored]`

### Requirement: The read tool accepts artifact locators

`read` MUST accept `artifact://` locators with its line selectors, `:raw`, and
`:outline` for a Markdown part. `read` MUST route the scheme before path
resolution. It MUST NOT need a Machine. A part name that does not
exist MUST return `not_found`. `edit` and `write` MUST refuse an `artifact://`
locator as `invalid_path`.

#### Scenario: A range of an artifact is read

- **WHEN** the model reads `artifact://bash-12/stdout:4900-5000`
- **THEN** the result holds lines 4,900 to 5,000 of that stream

#### Scenario: An artifact is read without a native executor

- **WHEN** `read` is offered, the current Machine is unreachable, and the
  model reads `artifact://search-3`
- **THEN** the read returns the artifact and no `machine_unavailable`

#### Scenario: An unknown part is not found

- **WHEN** the model reads `artifact://bash-2/stdin`
- **THEN** the tool returns `not_found`

#### Scenario: An artifact cannot be edited

- **WHEN** the model calls `edit` with the path `artifact://search-3`
- **THEN** the tool returns `invalid_path`

### Requirement: A bare artifact locator lists artifacts

`read("artifact://")` MUST list every artifact of the Chat, oldest first. Each
line MUST give the locator, the tool name, the size in lines and bytes, and
the creation time. `read` of a `bash` artifact MUST list its parts in the
same form. The list MUST include an artifact that a failed or replaced attempt
made.

#### Scenario: The Chat list names each artifact

- **WHEN** a Chat has the artifacts `search-1` and `bash-2` and the model reads `artifact://`
- **THEN** the result has one line for `artifact://search-1` and one line for `artifact://bash-2`

#### Scenario: An artifact of a replaced reply stays listed

- **WHEN** a Regenerate replaces a reply whose `search` call made `artifact://search-4`
- **THEN** `read("artifact://")` still lists `artifact://search-4`

#### Scenario: A bash artifact lists its streams

- **WHEN** the model reads `artifact://bash-2` and both streams did not fit
- **THEN** the result lists `artifact://bash-2/stdout` and `artifact://bash-2/stderr`

### Requirement: An artifact read checks each finding again

A `search`, `web_search`, or stored `grep` part MUST record the source locators and the line
range of each file, result, or answer that it holds. The range MUST include
its heading line. An answer records each of its citation URLs. Each read MUST evaluate the current `read` group on each finding that
the read serves. A refused finding MUST render each of its lines as
`[withheld]`, and every line number MUST stay the same.

#### Scenario: A new reject withholds a grep finding

- **WHEN** an operator adds a `read` reject for `/home/u/secrets/` after a `search` artifact stored passages from that directory
- **THEN** the heading and each line of those passages read as `[withheld]`
- **AND** every other line keeps its number

#### Scenario: A withheld file leaves the outline

- **WHEN** a finding of a `search` artifact is withheld and the model reads `artifact://search-<n>:outline`
- **THEN** the outline does not name the withheld file

#### Scenario: A bash part has no finding to check

- **WHEN** the model reads `artifact://bash-12/stdout`
- **THEN** the read evaluates no `read` group for lines inside the stream

### Requirement: Each producer keeps its own admission rule

A re-check MUST use the rule that admitted the finding. A `search` or stored `grep` finding is
refused unless the decision is an allow. A `web_search` finding is refused
only when a reject clause matches its URL. A `bypass` attempt MUST evaluate no
finding.

#### Scenario: A web result is withheld after a reject

- **WHEN** an operator adds a `read` reject for `example.com` after a `web_search` artifact stored a result from it
- **THEN** that result reads as `[withheld]` in the artifact

#### Scenario: A web result without an allow stays visible

- **WHEN** the `read` group has allows for host paths only and no reject that matches a stored URL
- **THEN** each result of the `web_search` artifact stays visible

#### Scenario: A bypassed Run sees every finding

- **WHEN** a `bypass` attempt reads a `search` artifact after a new `read` reject
- **THEN** no finding reads as `[withheld]`

### Requirement: Artifacts belong to their Chat and its owner

An artifact MUST be readable only in its own Chat and only by its owner. The
store MUST enforce this with row-level security, and it MUST fail closed
without identity. Another Chat MUST receive `not_found`. When the owner deletes the Chat, or
the owner is deleted, the system MUST delete its artifact rows.

#### Scenario: Another Chat of the same owner cannot read it

- **WHEN** Chat A made `artifact://search-1` and Chat B of the same owner has no artifact
- **THEN** a read of `artifact://search-1` in Chat B returns `not_found`

#### Scenario: Another owner cannot read it

- **WHEN** a query runs on the artifact rows of user A with the identity of user B
- **THEN** the store returns no row

#### Scenario: A query without identity reads nothing

- **WHEN** a query runs on the artifact rows with no identity
- **THEN** the store returns no row

#### Scenario: A deleted Chat leaves no artifact row

- **WHEN** the owner deletes a Chat that has three artifacts
- **THEN** no artifact row or part row of that Chat remains

### Requirement: An artifact is a Chat resource, not a replayed record

The system MUST keep an artifact until its Chat or its owner is deleted. It
MUST NOT expire an artifact. Replay and compaction MUST NOT include artifact
content. The model MUST reach that content only through `read` or a host file.

#### Scenario: An old artifact still reads

- **WHEN** a checkpoint absorbed the turn that made `artifact://search-1`
- **THEN** `read("artifact://search-1")` still returns the artifact

#### Scenario: A checkpoint does not carry the artifact

- **WHEN** compaction absorbs a turn with `artifact://search-1`
- **THEN** the checkpoint request holds no line of that artifact

### Requirement: Each tool declares how its result spills

Each tool MUST declare one spill shape, `head` or `tool`. A tool without a
declaration MUST use `head`. A `head` result keeps the head of its rendering
inline. A `tool` result builds its inline part and its artifact itself.
`bash`, `search`, and `web_search` MUST declare `tool`. The result cap MUST NOT
shorten a `tool` result. The system MUST NOT choose a shape by tool name.

#### Scenario: An MCP result keeps its head

- **WHEN** an MCP tool that declares no spill shape returns a result above the cap
- **THEN** the inline text is the head of its rendering
- **AND** its cap notice names the artifact

### Requirement: Artifact files hold the content as admitted

A host file MUST hold the artifact content as it was admitted when the
artifact was made. Only `read` on `artifact://` checks findings again. `bash`
reads the file with its host authority.

#### Scenario: A file keeps a later withheld finding

- **WHEN** a new `read` reject makes a `search` finding read as `[withheld]` through `artifact://`
- **THEN** the host file of that artifact still holds the finding

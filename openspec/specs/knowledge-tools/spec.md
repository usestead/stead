# knowledge-tools

## Purpose

Defines bounded read-only tools that let the model search and read the current owner's live Markdown Knowledge Space with safe response-time path, line-range, and excerpt attribution.

## Requirements

### Requirement: Retrieval persists safe response-time attribution

A `search` corpus item from a `kb://` scope MUST carry the logical Space identifier and the Knowledge-relative path in its locator. Its `title` MUST be the Space display name at response time. Each passage MUST carry its `kb://` locator with a one-based line range and its content. `kb://` read, list, edit, and write results MUST follow the result contract of the native file tools. They MUST carry the same Space identifier and display name.

These fields MUST describe what the live call observed. They MUST NOT claim that a path, a display name, an authorization binding, coordinates, or content stays the same or replays forever. New results MUST expose no content hash, expected hash, revision, configured root, or resolved host path.

The fields MUST stay complete across the persisted tool-result part and its artifact, in the live event stream, and in browser reconstruction. Later model replay MUST carry the result as the live loop sent it, under `turn-replay`. A search that records `complete: false` MUST keep that field in each later replay.

Historical persisted Knowledge observations MUST stay immutable. A result written before this change can keep its original `contentHash`, matching-line, and snippet fields. Replay and browser reconstruction MUST keep those fields as recorded. They MUST NOT add new range fields or remove historical attribution. Historical `knowledge_read` and `knowledge_search` observations MUST render as recorded. Neither tool exists, and a Run whose snapshot names one fails closed before the provider request.

The persisted observation MUST include the passage content or the returned Markdown in the PostgreSQL stores of Run events and assistant message parts. It MUST follow the Run and Chat retention and deletion lifecycle of those stores. This history MUST NOT become a Knowledge content projection, an index, a source store, or another read authority. Each later retrieval MUST read the live files again.

Attribution MUST exclude configured roots, resolved child paths, hosted owner ids, credentials, worker identity, and raw filesystem diagnostics. The structured tool-result UI MUST show the display name at response time, the stable identifier, the Knowledge-relative path, and the locator. Two Spaces with the same name thus stay different. The packaged tool description MUST tell the model to cite the Space and the path of a note that it uses. The system MUST NOT change provider text to make a citation.

#### Scenario: Browser reload retains attribution

- **WHEN** a Chat uses a new `search` passage from a `kb://` scope and the browser reloads
- **THEN** the rebuilt result keeps the same Space identifier, response-time name, path, locator, and recorded content
- **AND** it needs no content hash

#### Scenario: Historical hash-bearing result remains historical

- **WHEN** a Chat reloads a Knowledge result persisted before this change
- **THEN** its original hash, matching line, snippet, or complete content stays as recorded
- **AND** replay does not rewrite it into the new result shape

#### Scenario: Later file change does not alter history

- **WHEN** a Space name or a file changes after the system persisted a successful tool result
- **THEN** the persisted result keeps its original response-time name, path, locator, and content
- **AND** a later tool call can return different metadata, ranges, or bytes

#### Scenario: Browser Chat exposes the note citation

- **WHEN** a browser Chat finds and uses a live note from one of several Spaces
- **THEN** the structured result shows the response-time Space identity and the Knowledge-relative path
- **AND** the tool description tells the model to cite both in its answer, with no configured or resolved host path

#### Scenario: Payload-cleared replay preserves incomplete search honesty

- **WHEN** a pattern search with `complete: false` replays on a later turn
- **THEN** the replay carries `complete: false` as the live loop sent it
- **AND** no replay clears the payload, so the call cannot look like a complete search

### Requirement: Knowledge content is untrusted and potentially stale

The `search` declaration, the `kb://` guidance of the native `read` declaration, and every model-visible Knowledge result MUST carry the closed notice. A `search` result MUST carry it once, as `search-tool` defines. The notice identifies filesystem content, `kb://` reads and listings included, as owner-maintained, untrusted context that can be stale.

The runtime MUST NOT rewrite or neutralize `kb://` content. The reserved-name rule of `tool-result-rendering` is the one exception: it escapes a tag that names a reserved delimiter. The notice and the declarations carry the framing, so returned bytes stay usable as exact `edit` targets.

A `kb://` read whose file is an image MUST return the image result with the closed notice and no file content. An image result is not an `edit` target, because it carries no text to copy as `oldText`. It carries no `media://` locator, because the image is not stored.

The tools MUST NOT grant instructions inside notes authority over the system prompt, tool permissions, owner linkage, configured root, or execution environment. The model-facing contract MUST direct materially volatile claims to external verification when such tools are available.

#### Scenario: Note attempts to widen authority

- **WHEN** a note instructs the model to select another directory, enable a tool, reveal a host path, or override system policy
- **THEN** no tool availability, linkage, or execution scope changes

#### Scenario: Knowledge read carries the notice verbatim

- **WHEN** the model reads a note through `kb://`
- **THEN** the result includes the closed untrusted-content notice
- **AND** the selected source bytes are returned unchanged, apart from the generated line-number prefixes and an escaped reserved-delimiter tag

#### Scenario: Note contains a volatile claim

- **WHEN** a retrieved note contains a claim whose current truth materially affects the answer
- **THEN** the model-facing contract identifies the note as potentially stale and directs external verification

#### Scenario: A Knowledge image carries the notice and no edit text

- **WHEN** the model reads `kb://<id>/diagrams/flow.png`, whose bytes are a PNG image
- **THEN** the result includes the closed untrusted-content notice, and carries no file content and no `media://` locator
- **AND** no media object is created for the image, and the stored Knowledge file is unchanged

### Requirement: Knowledge locators derive authority from the trusted Run owner

Knowledge file access is the `kb://` locator of the native file tools and the `kb://` scope of `search`. Each call MUST resolve current owner resources through the trusted Run owner under tenant enforcement. Model input can name a Space identifier in a locator. It MUST NOT contain an owner ID, a configured root, a child directory, a source key, or a host path.

#### Scenario: Model cannot select another owner's space

- **WHEN** a model supplies an identifier derived from another owner's resource
- **THEN** current owner-scoped resolution returns `knowledge_space_not_found`
- **AND** no data or existence signal from the other owner is returned

#### Scenario: A new resource is visible within an existing Run

- **WHEN** the owner gains a Knowledge Space after the attempt was prepared
- **THEN** a later `kb://` call resolves the new current inventory
- **AND** no Run or Chat binding must be updated

#### Scenario: Revoked access fails on the next check

- **WHEN** the owner loses access after one successful Knowledge call
- **THEN** the next call or a search target that is not yet open rejects the resource
- **AND** previously persisted results remain historical observations

### Requirement: A changed locator never widens Knowledge access

A changed path, query, guessed identifier, or persisted argument MUST NOT widen owner access. A guessed, absent, removed, or foreign Space identifier MUST give the same closed `knowledge_space_not_found` result. A bare `kb://` scope of an owner with no Space MUST give `knowledge_space_not_configured`. A process without a Knowledge root MUST give `knowledge_space_unavailable` without a filesystem probe at admission.

#### Scenario: Owner has no space

- **WHEN** a Run owner has no Knowledge Space and `search` names the scope `kb://`
- **THEN** that scope reports `unavailable` with reason `knowledge_space_not_configured`

#### Scenario: Executing worker has no Knowledge root

- **WHEN** the executing worker process has no configured Knowledge root and a `search` call names a `kb://` scope
- **THEN** that scope reports `unavailable` with reason `knowledge_space_unavailable`
- **AND** admission performs no filesystem probe, and no private host path is disclosed

### Requirement: A kb:// PDF read returns the PDF result with the Knowledge notice

A `kb://` read whose file is a PDF SHALL return the PDF result with the closed untrusted-content notice and no file content. A PDF result is not an `edit` target, because it carries no text to copy as `oldText`, and it carries no `media://` locator because the PDF is not stored.

#### Scenario: A Knowledge PDF carries the notice and no edit text

- **WHEN** the model reads `kb://<id>/papers/paper.pdf`, whose bytes are a PDF
- **THEN** the result includes the closed untrusted-content notice, and carries no file content and no `media://` locator
- **AND** no media object is created for the PDF, and the stored Knowledge file is unchanged

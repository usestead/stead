# Spec Delta

## MODIFIED Requirements

### Requirement: Retained bytes stay on the server

Retained bytes MUST NOT be in a client response, a stream frame, model-facing text, or an application log. They MUST NOT be in a conversation read, a search index, a title input, or a recency digest. They MUST NOT be in a public share or a shared fork. The chat history response, the tool body read, the context item read, and the run event stream MUST remove them. Retained bytes leave the server only in an attached image or PDF part of a provider request.

#### Scenario: The history response omits retained bytes

- **WHEN** the owner reads the messages of a Chat whose reply holds a retained `read` image
- **THEN** the history or the tool body read gives the full result and its `thumbnail`
- **AND** no part of either response carries the retained bytes

#### Scenario: The stream omits retained bytes

- **WHEN** a live or replayed Run stream reports a `read` call that retained an image or a PDF
- **THEN** no stream frame carries the retained bytes

#### Scenario: The run event stream omits retained bytes

- **WHEN** the owner reads the events of a Run whose `tool.completed` or `run.continued` event holds retained bytes
- **THEN** each event frame carries its payload without the retained bytes

#### Scenario: Model-facing text omits retained bytes

- **WHEN** a request replays a retained `read` result or prompt-import entry
- **THEN** the result text and the item text carry no part of the retained bytes

#### Scenario: A prompt-import entry's bytes are not in the history response

- **WHEN** the owner reads the messages of a Chat whose user message imported `@shot.png`
- **THEN** the image entry of the `prompt-imports` item carries its `thumbnail`, `width`, `height`, and `mediaType`
- **AND** it carries no retained bytes

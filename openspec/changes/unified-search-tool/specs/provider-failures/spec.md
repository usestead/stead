## MODIFIED Requirements

### Requirement: The Run keeps the parts of the failed send through its last settled tool part

The Run MUST keep the parts of the failed send through its last settled tool part, as `turn-actions`
defines that part. It MUST also keep the context items directly after it. The later parts of that
send are the cut. A `model.superseded` event MUST name the cut, in each outcome of the wait. That
event names no kept part. The next request MUST carry the kept parts, and no part of the cut.

#### Scenario: The text after the last tool call is not kept

- **WHEN** a send streams text, a complete `read` tool-call part, more text, and then breaks
- **THEN** the reply keeps the first text and the `read` part with its result
- **AND** the live view removes the text after the `read` part, and a reload shows the same parts
- **AND** the next request does not carry the text after the `read` part

#### Scenario: Text between two kept calls stays

- **WHEN** a send streams a `read` tool-call part, text, a `search` tool-call part, more text, and then breaks
- **THEN** the reply keeps the `read` part, the text after it, and the `search` part
- **AND** only the text after the `search` part is superseded

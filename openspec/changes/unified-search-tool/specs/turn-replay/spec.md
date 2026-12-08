## MODIFIED Requirements

### Requirement: Tool results replay in their live rendering

A replayed tool result MUST carry the output that the live loop sent for that
call: the same output type and the same text. The rendering of
`tool-result-rendering` makes both, except for a call that the AI SDK refused. The system MUST NOT add a frame, an outcome
line, an artifact line, or other text to a replayed result. A JSON result MUST
replay as a JSON output. A call with no live result MUST replay the failure
rendering of its stored outcome.

#### Scenario: A text result replays as it was sent

- **WHEN** a later turn replays the result of `read("/work/draft.md")`
- **THEN** the output text is equal to the text that the live loop sent for that call
- **AND** no untrusted-output frame and no outcome line surrounds it

#### Scenario: A JSON result replays as a JSON output

- **WHEN** an MCP tool returned a JSON result, and a later turn replays it
- **THEN** the replayed result is a JSON output with the value that the live loop sent

#### Scenario: A spilled result names its artifact once

- **WHEN** a later turn replays a `search` result whose cap notice names `artifact://search-7`
- **THEN** the replayed text carries that cap notice as the live loop sent it
- **AND** the result carries no separate `Artifact:` line

#### Scenario: A call that ended with its Run replays its outcome

- **WHEN** a Run was cancelled while a `read` call was open, and a later turn replays that call
- **THEN** the replayed result is the failure rendering of `tool-result-rendering` for the outcome `cancelled`

#### Scenario: A failure replays as it was sent

- **WHEN** an earlier `read` call failed with `permission_denied` for a refused redirect hop
- **THEN** the replayed result is the failure output that the live loop sent, with its type, its message, and the refused locator

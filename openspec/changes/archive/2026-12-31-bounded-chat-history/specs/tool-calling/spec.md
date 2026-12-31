# Spec Delta

## MODIFIED Requirements

### Requirement: Model-authored tool intent is presentation metadata

The declarations for `bash`, `read`, `edit`, `write`, `search`, `wait`, `stop`, `enter_workspace`, and `web_search` MUST require `i`. It MUST be a nonblank string of at most 120 characters in the canonical declaration. Executor schemas MUST remain unchanged. Before validation, admission, or execution, the host MUST remove `i` from the executor arguments and keep it as display-only intent. It MUST NOT change eligibility, permission, native-attempt identity, or an MCP argument.

Owner history, events, kept-part replay, and live streams MUST preserve the separate intent field. Public shares, exports, and search MUST omit it. Stored inputs and model-history arguments MUST keep `i` as the model sent it, also for refused calls. When the owner history holds only a preview of an input, the tool body read MUST return the original input. SDK refusal diagnostics MUST keep their original text. Trusted host calls MUST require no synthetic intent. MCP schemas and server-owned `i` arguments MUST remain unchanged.

#### Scenario: A described command still receives ordinary admission

- **WHEN** a model requests `bash` with an intent and a rejected command
- **THEN** policy rejects the command, and the intent has no effect on that decision
- **AND** admission receives the command without `i`
- **AND** owner history preserves the separate intent
- **AND** the owner can read the original input from the history or from the tool body read

#### Scenario: An internal read does not need model presentation data

- **WHEN** a trusted instruction or skill read supplies only a path
- **THEN** its unchanged executor schema validates and executes it
- **AND** the host invents no intent

#### Scenario: Reconnection preserves the intent beside the real arguments

- **WHEN** events or Continue reconstruct a tool part with intent
- **THEN** that intent agrees with owner history
- **AND** its input agrees with the original input that the owner can read

#### Scenario: A later request shows the model its own intent

- **WHEN** an earlier call has `i: "Checking files"`
- **THEN** later model history keeps those exact arguments

#### Scenario: An MCP argument named i keeps its server-defined meaning

- **WHEN** an MCP schema defines and receives `i`
- **THEN** the host neither replaces nor removes that server argument

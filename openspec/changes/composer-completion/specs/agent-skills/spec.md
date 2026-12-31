# agent-skills delta

## ADDED Requirements

### Requirement: An owner can list the skills that a Chat can load

`GET /api/v1/chats/:id/skills` MUST return the skills that an explicit mention in that Chat selects. It MUST
compose the operator sources and the sources of the bound Workspace with the precedence of a Run. It MUST leave
out an unavailable entry after that composition. It MUST include a manual-only entry.

#### Scenario: A skill of the Workspace

- **WHEN** a Chat is bound to a Workspace with the package `.agents/skills/deploy`, and the owner reads the list
- **THEN** the list holds `deploy` with the origin `workspace`, and each available operator skill

#### Scenario: The same name in both places

- **WHEN** the operator and the Workspace each have the package `review`
- **THEN** the list holds `review` one time, with the description and the origin of the Workspace

#### Scenario: A broken package hides the other one

- **WHEN** the Workspace has an invalid package `review`, and the operator has a valid one
- **THEN** the list does not hold `review`, as a mention of it would fail

#### Scenario: A manual-only skill

- **WHEN** a package disables proactive use
- **THEN** the list holds it

### Requirement: The list of a Chat shows no path

Each entry MUST hold only a name, a description, and an origin. The response MUST NOT hold a source directory, a
package directory, or a diagnostic.

#### Scenario: A failed package

- **WHEN** a package of the Workspace cannot be read
- **THEN** no text of the response holds a path of the Machine

### Requirement: The list of a Chat says when it is not complete

The response MUST say whether the Chat has no usable Workspace (`none`), whether its skills are all read
(`complete`), or not all (`incomplete`). An offline Machine, a limit, or the deadline of 10 seconds MUST give
200 with `incomplete` and the entries that were read.

#### Scenario: The Machine is offline

- **WHEN** the Machine of the Workspace does not answer
- **THEN** the route answers 200 within the deadline, with the operator skills and `incomplete`

#### Scenario: A Chat without a Workspace

- **WHEN** a Chat has no Workspace
- **THEN** the list holds the operator skills, and the state is `none`

### Requirement: The list of a Chat follows the checks of a Run

The route MUST read the Machine only when `read` is offered, the Machine is the one of the binding, and the
`enter_workspace` rules accept the root. Otherwise the state MUST be `none`. When `read` is not offered, the
list MUST be empty. A Chat of another owner MUST give 404, and no request to a Machine.

#### Scenario: Another owner

- **WHEN** user B reads the skills of a Chat of user A
- **THEN** the route answers 404, and no Machine gets a request

#### Scenario: The operator rejects the root

- **WHEN** the operator rejects the bound root for `enter_workspace` after the entry
- **THEN** the list holds the operator skills only, and the state is `none`

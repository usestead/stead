# agent-skills delta

## ADDED Requirements

### Requirement: An owner can list the skills that a mention can load

`GET /api/v1/skills/mentions` MUST list the skills that an explicit mention selects. With `chatId` it MUST
compose the operator sources and the sources of the bound Workspace with the precedence of a Run. Without
`chatId` it MUST list the operator skills. It MUST leave out an unavailable entry after that composition. It MUST
include a manual-only entry. The entries MUST be in the order of their names.

#### Scenario: A skill of the Workspace

- **WHEN** a Chat is bound to a Workspace with the package `.agents/skills/deploy`, and the owner reads the list
  of that Chat
- **THEN** the list holds `deploy` with the origin `workspace`, and each available operator skill

#### Scenario: The same name in both places

- **WHEN** the operator and the Workspace each have the package `review`
- **THEN** the list holds `review` one time, with the description and the origin of the Workspace

#### Scenario: A broken package hides the other one

- **WHEN** the Workspace has an invalid package `review`, and the operator has a valid one
- **THEN** the list does not hold `review`, because a mention of it fails

#### Scenario: A name of digits only

- **WHEN** an available skill has the name `5`, which a mention cannot select because `$5` is an amount of money
- **THEN** the list does not hold it, and it holds a skill `2fa`

#### Scenario: A manual-only skill

- **WHEN** a package disables proactive use
- **THEN** the list holds it

#### Scenario: Before the first message

- **WHEN** the owner reads the list without `chatId`
- **THEN** it holds the available operator skills

### Requirement: The mention list shows no path

Each entry MUST hold only a name, a description, and an origin. The response MUST NOT hold a source directory, a
package directory, or a diagnostic.

#### Scenario: A failed package

- **WHEN** a package of the Workspace cannot be read
- **THEN** no text of the response holds a path of the Machine

### Requirement: The mention list says when a source is missing

The response MUST be 200 with `complete: false` when a source was not read completely. The causes are an
unavailable operator catalog, an unreachable or offline Machine, a source that cannot be listed or is over a
limit, and the deadline of 10 seconds. The deadline MUST include the time to connect. Only a source that was read
completely MUST contribute. A source directory that does not exist MUST count as read. An unavailable operator
catalog MUST give an empty list, as a Run then has no skill.

#### Scenario: The Machine is offline

- **WHEN** the Machine of the Workspace does not answer
- **THEN** the route answers 200 within the deadline, with the operator skills and `complete: false`

#### Scenario: This process does not reach the Machine

- **WHEN** a worker reaches the Machine of the binding, and the API process does not
- **THEN** the route answers 200 with the operator skills and `complete: false`

#### Scenario: The operator catalog is unavailable

- **WHEN** an operator directory cannot be read, and the Workspace has skills
- **THEN** the list is empty, and `complete` is false

#### Scenario: A Workspace without skills

- **WHEN** the Workspace has none of the three source directories
- **THEN** the list holds the operator skills, and `complete` is true

#### Scenario: The deadline ends the last source

- **WHEN** the deadline ends the read of `.stead/skills` after the other two sources were read
- **THEN** the list holds the skills of those two, and `complete` is false

### Requirement: The mention list follows the checks of a Run

The route MUST read a Workspace only when a Run in the mode `default` would keep it. `read` and
`enter_workspace` are offered, the Machine is the one of the binding, the `enter_workspace` rules accept the root, and the root exists at the same real path. Otherwise the list MUST hold the operator skills with `complete: true`. When `read` is
not offered, the list MUST be empty. A Chat of another owner MUST give 404, and no request to a Machine.

#### Scenario: Another owner

- **WHEN** user B reads the list of a Chat of user A
- **THEN** the route answers 404, and no Machine gets a request

#### Scenario: The operator rejects the root

- **WHEN** the operator rejects the bound root for `enter_workspace` after the entry
- **THEN** the list holds the operator skills only, and `complete` is true

#### Scenario: The root is gone

- **WHEN** the bound directory was removed from the Machine
- **THEN** the list holds the operator skills only, and `complete` is true

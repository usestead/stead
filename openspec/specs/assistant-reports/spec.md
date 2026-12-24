# assistant-reports Specification

## Purpose

A report records a problem with Stead that the assistant observes during a Run. The owner reads and deletes own reports in Settings. Listed administrators read the reports of all owners in Administration.

## Requirements

### Requirement: The report tool records an observation

The `report` tool MUST accept a `type` and a `description`. The `type` MUST be `tool`, `configuration`, `model`, `context`, `prompt_injection`, or `other`. The `description` MUST contain from 1 to 2000 characters after Stead removes outer spaces. Stead MUST refuse other arguments. A successful call MUST return the ID of the stored report.

#### Scenario: A Run records a tool problem and continues

- **WHEN** a tool refuses a valid argument and the assistant calls `report` with the type `tool`
- **THEN** the call returns a report ID
- **AND** the Run continues to its usual end

#### Scenario: A Run records a suspected prompt injection

- **WHEN** a web page contains instructions for the assistant and the assistant calls `report` with the type `prompt_injection`
- **THEN** the owner can list that report after the Run ends

#### Scenario: An oversized description is refused

- **WHEN** the assistant calls `report` with a description of 2001 characters
- **THEN** the call fails
- **AND** Stead stores no report

#### Scenario: An unknown type is refused

- **WHEN** the assistant calls `report` with the type `bug`
- **THEN** the call fails
- **AND** Stead stores no report

### Requirement: Stead derives the source of a report

Stead MUST take the owner, Chat, Run, tool call, model, Stead version, and time of a report from the Run. The model MUST NOT supply or change these values. The model of a report MUST be the model that serves the Run at the time of the call.

#### Scenario: A report after a model switch

- **WHEN** a Run changes from model A to model B and the assistant then calls `report`
- **THEN** the report names model B

#### Scenario: The model names another owner

- **WHEN** the assistant calls `report` with an additional `ownerUserId` argument
- **THEN** Stead refuses the call and stores no report

### Requirement: Reports of one Run are bounded

A Run MUST have a maximum of 20 reports. A call above the limit MUST fail with `limit`.

#### Scenario: A provider repeats a tool call ID

- **WHEN** the assistant calls `report` two times in one Run and the provider gives both calls the same ID
- **THEN** Stead stores two reports

#### Scenario: The limit stops a loop

- **WHEN** a Run has 20 reports and the assistant calls `report` again
- **THEN** the call fails with `limit`
- **AND** the Run continues

### Requirement: A report contains no configured credential

Stead MUST replace each configured credential value in a description before it stores the report.

#### Scenario: The description quotes a provider key

- **WHEN** the assistant calls `report` with a description that contains a configured provider key
- **THEN** the stored description does not contain the key

### Requirement: A failed report does not end the Run

If Stead cannot store a report, the call MUST fail and MUST NOT return a report ID. The failure MUST NOT end the Run.

#### Scenario: The database refuses the write

- **WHEN** the database refuses the write of a report
- **THEN** the assistant receives an error result
- **AND** the Run continues

### Requirement: The report tool is read-only for permission modes

The `report` tool MUST declare the read-only classification. A `read-only` Run MUST admit it. In `default` and `read-only` Runs, the operator's `report` permission group MUST apply to each call. Stead MUST NOT offer the tool when the operator sets that group to `false`.

#### Scenario: A read-only Run records a report

- **WHEN** the operator's `report` group allows the call and a `read-only` Run calls `report`
- **THEN** the call succeeds

#### Scenario: The operator turns reports off

- **WHEN** the operator sets `tools.permissions.report` to `false`
- **THEN** the tool catalog of a Run does not contain `report`

### Requirement: The owner lists and deletes own reports

The API MUST let an owner list the reports of that owner, newest first, one page at a time. The list MUST accept a `type` filter. Each page MUST include the number of reports of each type, without regard to the filter. Each item MUST include the Chat ID, the Chat title, and the sequence of the message that the Run answered when it recorded the report. A later steer MUST NOT change that sequence. The API MUST let the owner delete one report.

#### Scenario: The owner filters by type

- **WHEN** the owner has reports of the types `tool` and `prompt_injection` and lists the type `prompt_injection`
- **THEN** the list contains only the `prompt_injection` reports
- **AND** the page shows how many reports of each type the owner has

#### Scenario: The owner deletes the last item of a page

- **WHEN** the owner reads a page, deletes its last report, and reads the next page with the same cursor
- **THEN** the next page contains the older reports

### Requirement: Reports stay with their owner

An owner MUST NOT read, delete, or infer a report of another owner through the owner routes. Stead MUST enforce this rule in the database and MUST fail closed without an owner identity. An owner fork, a shared fork, and a public share MUST NOT contain or copy a report.

#### Scenario: Another owner lists reports

- **WHEN** owner A has a report and owner B lists reports
- **THEN** the list of owner B does not contain it

#### Scenario: Another owner deletes a report

- **WHEN** owner B deletes a report of owner A
- **THEN** the API responds `404`, as it does for an unknown ID
- **AND** owner A keeps the report

#### Scenario: A fork starts with no reports

- **WHEN** a user forks a Chat that has a report
- **THEN** the new Chat has no report

### Requirement: Deletion of a Chat deletes its reports

When an owner deletes a Chat, Stead MUST delete all reports of that Chat.

#### Scenario: The owner deletes the source Chat

- **WHEN** the owner deletes a Chat that has a report
- **THEN** neither the owner list nor the Administration list contains the report

### Requirement: Administration lists the reports of all owners

The API MUST let a user with Administration access list the reports of all owners, newest first, with the same filter, counts, and pages. Each item MUST include the name and email of the owner, the Chat ID, and the Run ID. An item MUST NOT include the Chat title or a message. This access MUST NOT let the user change or delete a report of another owner.

#### Scenario: An administrator lists all reports

- **WHEN** owners A and B each have a report and a listed administrator opens the Administration list
- **THEN** the list contains both reports with their owners

#### Scenario: A user without Administration access is refused

- **WHEN** a user who is not in `adminUserIds` requests the Administration list
- **THEN** the API responds `403` and returns no report

#### Scenario: An administrator tries to delete a report of another owner

- **WHEN** a listed administrator deletes a report of another owner
- **THEN** the API responds `404`
- **AND** the owner keeps the report

### Requirement: The web app shows both lists

Settings MUST have a Reports page with the reports of the owner. Administration MUST have a Reports page with the reports of all owners. The Settings page MUST tell the owner that administrators can read these reports. A report in Settings MUST link to its turn. A report in Administration MUST NOT link to a Chat.

#### Scenario: The owner opens the source of a report

- **WHEN** the owner selects the Chat link of a report in Settings
- **THEN** the web app opens that Chat at the message that the Run answered when it recorded the report

#### Scenario: The owner has no reports

- **WHEN** an owner with no reports opens the Reports page
- **THEN** the page explains what a report is

### Requirement: A report is inert data

The web app MUST show a description as plain text. It MUST NOT make a link, an image, or formatted text from the description. Stead MUST NOT add a stored report to the context of another Chat, send it out of the installation, or start work from it.

#### Scenario: A description contains markup

- **WHEN** a description contains `[open](https://example.com)` and an HTML tag
- **THEN** both Reports pages show these characters as text
- **AND** the pages contain no link to `https://example.com`

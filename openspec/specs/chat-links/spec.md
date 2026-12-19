# chat-links Specification

## Purpose

A Chat link records that one Chat worked on one GitHub pull request. The assistant and the owner add and remove links. The owner sees each link in the Session details, with pull request status when `read` admits it.

## Requirements

### Requirement: A Chat link names one pull request

A Chat link MUST name one GitHub pull request URL of the form `https://github.com/<owner>/<repo>/pull/<n>`. The number MUST be from 1 to 2147483647. Stead MUST remove a query and a fragment from the URL. Stead MUST refuse any other URL with `invalid_path`. Stead MUST store the link without a GitHub request.

#### Scenario: A copied comment URL becomes the pull request URL

- **WHEN** the assistant links `https://github.com/usestead/stead/pull/7#issuecomment-1`
- **THEN** the link URL is `https://github.com/usestead/stead/pull/7`

#### Scenario: A pull request sub-page is refused

- **WHEN** the assistant links `https://github.com/usestead/stead/pull/7/files`
- **THEN** the call fails with `invalid_path`
- **AND** the Chat has no new link

#### Scenario: An issue URL is refused

- **WHEN** the assistant links `https://github.com/usestead/stead/issues/7`
- **THEN** the call fails with `invalid_path`

#### Scenario: A number above the limit is refused

- **WHEN** the assistant links `https://github.com/usestead/stead/pull/2147483648`
- **THEN** the call fails with `invalid_path`

### Requirement: The link key makes two spellings one link

The link key MUST be the link URL with lowercase owner and repository names. A Chat MUST have a maximum of one link for each link key. The link MUST keep the URL of its first add.

#### Scenario: Two spellings name one link

- **WHEN** the assistant links `https://github.com/Usestead/Stead/pull/7` and then `https://github.com/usestead/stead/pull/7`
- **THEN** the Chat has one link
- **AND** its URL is `https://github.com/Usestead/Stead/pull/7`

### Requirement: The link tool adds a link to its own Chat

The `link` tool MUST accept one `path` and add a Chat link to the Chat of its Run. A link from the tool MUST record its origin as `tool` and its Run. A successful call MUST return the link URL. If the Chat already has the link, the call MUST succeed and MUST NOT change the link.

#### Scenario: A repeated link changes nothing

- **WHEN** the assistant links one pull request two times in one Chat
- **THEN** both calls succeed
- **AND** the link keeps the Run of the first call

### Requirement: A Chat holds a maximum of 50 links

A Chat MUST hold a maximum of 50 links. An add of a new link to a Chat with 50 links MUST fail with `limit`. An add of a link that the Chat already has MUST succeed at the limit. Two adds at the same time MUST NOT make more than 50 links.

#### Scenario: The cap stops a loop

- **WHEN** a Chat holds 50 links and the assistant links one more pull request
- **THEN** the call fails with `limit`

#### Scenario: A repeated link succeeds at the cap

- **WHEN** a Chat holds 50 links and the assistant links one of them again
- **THEN** the call succeeds

### Requirement: The unlink tool removes a link from its own Chat

The `unlink` tool MUST accept one `path` and remove the link with the same link key from the Chat of its Run. An invalid URL MUST fail with `invalid_path`. If the Chat has no such link, the call MUST fail with `not_found`.

#### Scenario: The assistant removes a link with a different spelling

- **WHEN** the Chat links `https://github.com/usestead/stead/pull/7` and the assistant unlinks `https://github.com/Usestead/Stead/pull/7`
- **THEN** the Chat has no link to that pull request

#### Scenario: A missing link is not found

- **WHEN** the assistant unlinks a pull request that the Chat does not link
- **THEN** the call fails with `not_found`

### Requirement: An archived Chat refuses link changes

Stead MUST refuse each add and each remove of a link on an archived Chat. The `link` and `unlink` tools MUST fail with `archived`. The API MUST respond `409` with `archived`. A live Run that continues after archive MUST get the same refusal.

#### Scenario: A live Run links after archive

- **WHEN** the owner archives a Chat while its Run is live, and the Run then calls `link`
- **THEN** the call fails with `archived`
- **AND** the Chat has no new link

#### Scenario: An archived Chat refuses an owner add

- **WHEN** the owner adds a link to an archived Chat through the API
- **THEN** the API responds `409` with `archived`
- **AND** the Chat has no new link

### Requirement: A link does not watch or read the pull request

A Chat link MUST NOT start a monitor. The `link` and `unlink` tools MUST NOT send a GitHub request.

#### Scenario: A link starts no monitor

- **WHEN** the assistant links a pull request
- **THEN** the Chat has no new monitor
- **AND** Stead sends no GitHub request

### Requirement: The link tools are read-only for permission modes

The `link` and `unlink` tools MUST declare the read-only classification, as `monitor` does. A `read-only` Run MUST admit them. In `default` and `read-only` Runs, the operator's permission group for each tool MUST apply to each call. There, a call without an allowing group MUST be rejected as `no_allow`.

#### Scenario: A read-only Run links a pull request

- **WHEN** the operator's `link` group allows the call, and a `read-only` Run calls `link` with a pull request URL
- **THEN** the call succeeds and the Chat has the link

#### Scenario: No group rejects the call

- **WHEN** the operator configures no `link` group and a Run calls `link`
- **THEN** the call is rejected as `no_allow` with `permission_denied`

### Requirement: The owner manages the links of a Chat

The API MUST let the owner list, add, and remove the links of an owned Chat. An owner add MUST follow the URL, link key, and limit rules of the `link` tool. An owner add MUST record its origin as `owner`. The list MUST order the links by creation time and then by link ID.

#### Scenario: The owner removes a link that the assistant made

- **WHEN** the assistant links a pull request and the owner removes that link through the API
- **THEN** the list of the Chat has no link to that pull request

### Requirement: The owner API reports each add result

A new link MUST return `201`. An add of a link that the Chat has MUST return `200` and that link. An invalid URL MUST return `400` with `invalid_path`. An add above the limit MUST return `409` with `limit`. A remove MUST name the Chat and the link ID and MUST return `204`. A link ID that the Chat does not have MUST return `404`.

#### Scenario: A link ID from another Chat of the owner

- **WHEN** the owner removes a link of Chat B through the route of Chat A
- **THEN** the API responds `404`
- **AND** Chat B keeps the link

### Requirement: The list shows pull request status only when read admits it

The list MUST include the status of a link only when the GitHub token is set, `read` is offered, and `read` admits the link URL. `read` MUST also admit the URL that GitHub returns. Each decision MUST use the `default` mode for that Chat. The status MUST contain the title, the number, the state, the added and deleted lines, and the CI rollup. Without status, a link MUST show its URL and its number.

#### Scenario: No token is configured

- **WHEN** the operator configures no GitHub token and the owner lists the links of a Chat
- **THEN** each link has its URL and its number and has no status

#### Scenario: The read tool is not offered

- **WHEN** the operator configures a GitHub token but `read` is not offered, and the owner lists the links
- **THEN** no link has status
- **AND** Stead sends no GitHub request

#### Scenario: Policy denies the link URL

- **WHEN** the `read` policy rejects a link URL and the owner lists the links
- **THEN** that link has no status
- **AND** Stead sends no GitHub request for that link

#### Scenario: Policy denies the URL that GitHub returns

- **WHEN** GitHub returns a URL that the `read` policy rejects, and the owner lists the links
- **THEN** that link has no status

#### Scenario: One missing pull request does not hide the others

- **WHEN** GitHub returns no pull request for one link of three
- **THEN** that link has no status
- **AND** the other two links have their status

### Requirement: Status reads stay inside the shared GitHub budget

Each API process MUST send a maximum of one status request for one Chat in 60 seconds. In that period, the list MUST return the result of the last request. An add or a remove of a link MUST end the period for its Chat. During a known GitHub rate limit wait, the list MUST send no request and MUST return the links. The status MUST NOT enter model context.

#### Scenario: Two lists in one minute

- **WHEN** the owner lists the links of a Chat two times in 10 seconds through one API process
- **THEN** Stead sends one status request

#### Scenario: A new link gets its status at once

- **WHEN** the owner lists the links of a Chat, adds a link, and lists again in 10 seconds
- **THEN** the second list has the status of the new link

#### Scenario: A list during a rate limit wait

- **WHEN** the GitHub credential waits for a rate limit reset and the owner lists the links
- **THEN** Stead sends no GitHub request
- **AND** the API returns every link

### Requirement: The Changes section lists the links

The Session details **Changes** section MUST show one row for each link of the open Chat. The section MUST let the owner add a link from a pull request URL and remove a link from its row. The folded summary MUST show the number of links. The section MUST show the title as plain text.

#### Scenario: A Chat with no links

- **WHEN** the owner opens Session details for a Chat with no links
- **THEN** the **Changes** section shows no pull request rows and an add control

### Requirement: Links stay with their owner and their Chat

Stead MUST keep each Chat link under forced row-level security for its owner. Another user MUST NOT list, add, or remove a link of a Chat that they do not own. An owner fork, a shared fork, and a public share MUST NOT copy or show a link record. A deleted Chat MUST delete its links.

#### Scenario: Another owner reads the links

- **WHEN** user B lists, adds, or removes links through the routes of user A's Chat
- **THEN** the API responds as for a Chat that does not exist
- **AND** a direct database read as user B returns no link rows of user A

#### Scenario: An owner fork starts with no links

- **WHEN** the owner forks a Chat that links two pull requests
- **THEN** the fork has no links
- **AND** the source Chat keeps both links

#### Scenario: A public share shows no link records

- **WHEN** an anonymous visitor opens the public share of a Chat with links
- **THEN** the share response contains no link record and no status

#### Scenario: A shared fork starts with no links

- **WHEN** user B forks the public share of user A's Chat with links
- **THEN** the fork has no links

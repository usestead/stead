## ADDED Requirements

### Requirement: A Chat link names one pull request by its link key

A Chat link MUST name one GitHub pull request URL of the form `https://github.com/<owner>/<repo>/pull/<n>`. Stead MUST make the link key from the URL without a GitHub request. The link key MUST use the lowercase owner and repository names. Stead MUST refuse any other locator with `invalid_path`.

#### Scenario: Two spellings name one link

- **WHEN** the assistant links `https://github.com/Usestead/Stead/pull/7` and then `https://github.com/usestead/stead/pull/7`
- **THEN** the Chat has one link
- **AND** its link key is `https://github.com/usestead/stead/pull/7`

#### Scenario: A pull request sub-page is refused

- **WHEN** the assistant links `https://github.com/usestead/stead/pull/7/files`
- **THEN** the call fails with `invalid_path`
- **AND** the Chat has no new link

#### Scenario: An issue URL is refused

- **WHEN** the assistant links `https://github.com/usestead/stead/issues/7`
- **THEN** the call fails with `invalid_path`

### Requirement: The link tool adds a link to its own Chat

The `link` tool MUST accept one `path` and add a Chat link to the Chat of its Run. A Chat link MUST record its origin as `tool` and the Run that made it. A successful call MUST return the link key. If the Chat already has the link, the call MUST succeed and MUST NOT change the link. A Chat MUST hold a maximum of 50 links. The 51st link MUST fail with `limit`.

#### Scenario: A repeated link changes nothing

- **WHEN** the assistant links one pull request two times in one Chat
- **THEN** both calls succeed
- **AND** the link keeps the Run of the first call

#### Scenario: The cap stops a loop

- **WHEN** a Chat holds 50 links and the assistant links one more pull request
- **THEN** the call fails with `limit`

### Requirement: The unlink tool removes a link from its own Chat

The `unlink` tool MUST accept one `path` and remove the Chat link with the same link key from the Chat of its Run. If the Chat has no such link, the call MUST fail with `not_found`. The assistant MUST NOT add or remove a link of another Chat.

#### Scenario: The assistant removes a wrong link

- **WHEN** the assistant unlinks `https://github.com/Usestead/Stead/pull/7` and the Chat links `https://github.com/usestead/stead/pull/7`
- **THEN** the Chat has no link to that pull request

#### Scenario: A missing link is not found

- **WHEN** the assistant unlinks a pull request that the Chat does not link
- **THEN** the call fails with `not_found`

### Requirement: A link does not watch or read the pull request

A Chat link MUST NOT start a monitor. A Chat link MUST NOT wake the Chat. The `link` and `unlink` tools MUST NOT send a GitHub request. A link MUST NOT change a `read` permission decision.

#### Scenario: A linked pull request merges

- **WHEN** a Chat links a pull request and has no monitor on it, and the pull request merges
- **THEN** Stead creates no notice and starts no Run for that Chat

### Requirement: The link tools are read-only for permission modes

The `link` and `unlink` tools MUST declare the read-only classification, as `monitor` does. A `read-only` Run MUST admit them. The operator's permission group for each tool MUST apply to each call.

#### Scenario: A read-only Run links a pull request

- **WHEN** a `read-only` Run calls `link` with a pull request URL
- **THEN** the call succeeds and the Chat has the link

### Requirement: The owner manages the links of a Chat

The owner MUST list, add, and remove the links of an owned Chat through the API. An owner add MUST follow the locator rule, the duplicate rule, and the cap of the `link` tool. An owner add MUST record its origin as `owner`. The list MUST return the links in the order of creation. The API MUST refuse an add or a remove on an archived Chat with `409`.

#### Scenario: The owner removes a link that the assistant made

- **WHEN** the assistant links a pull request and the owner removes that link through the API
- **THEN** the list of the Chat has no link to that pull request

#### Scenario: An archived Chat refuses an add

- **WHEN** the owner adds a link to an archived Chat
- **THEN** the API responds `409`
- **AND** the Chat has no new link

### Requirement: The list shows pull request status only when read admits it

A listed link MUST include its pull request status only when the GitHub token is configured and `read` admits the link key in the `default` mode for that Chat. `read` MUST also admit the URL that GitHub returns for the pull request. The status MUST contain the title, the number, the state, the added and deleted lines, and the CI rollup. In all other conditions, the link MUST show its URL and number only. The status MUST NOT enter model context.

#### Scenario: No token is configured

- **WHEN** the operator configures no GitHub token and the owner lists the links of a Chat
- **THEN** each link has its URL and its number and has no status

#### Scenario: Policy denies the pull request

- **WHEN** the `read` policy rejects a linked URL and the owner lists the links
- **THEN** that link has no status
- **AND** Stead sends no GitHub request for that URL

#### Scenario: GitHub does not return the pull request

- **WHEN** GitHub returns no pull request for a link
- **THEN** that link has no status
- **AND** the list still returns every other link

#### Scenario: Policy denies the URL that GitHub returns

- **WHEN** a linked repository moved to an owner that the `read` policy rejects, and the owner lists the links
- **THEN** that link has no status

### Requirement: The Changes section lists the links

The Session details **Changes** section MUST show one row for each link of the open Chat. The owner MUST add a link from a pull request URL and remove a link from its row. The folded summary MUST show the number of links.

#### Scenario: A Chat with no links

- **WHEN** the owner opens Session details for a Chat with no links
- **THEN** the **Changes** section shows no pull request rows and an add control

### Requirement: Links stay with their owner and their Chat

Stead MUST keep each Chat link under forced row-level security for its owner. Another user MUST NOT list, add, or remove a link of a Chat that they do not own. An owner fork, a shared fork, and a public share MUST NOT copy or show a link of the source Chat. A deleted Chat MUST delete its links.

#### Scenario: Another owner lists the links

- **WHEN** user B lists the links of user A's Chat through the API
- **THEN** the API responds as for a Chat that does not exist
- **AND** a direct database read as user B returns no link rows of user A

#### Scenario: An owner fork starts with no links

- **WHEN** the owner forks a Chat that links two pull requests
- **THEN** the fork has no links
- **AND** the source Chat keeps both links

#### Scenario: A public share shows no links

- **WHEN** an anonymous visitor opens the public share of a Chat with links
- **THEN** the share response contains no link and no link URL

#### Scenario: A shared fork starts with no links

- **WHEN** user B forks the public share of user A's Chat with links
- **THEN** the fork has no links

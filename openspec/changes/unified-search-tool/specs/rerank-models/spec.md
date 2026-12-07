## MODIFIED Requirements

### Requirement: A rerank request carries the criterion and the card texts

`query` MUST be the caller's `objective` when present, else its `query`.
`documents` MUST hold the card texts in card-key order. The system MUST
replace the rerank provider's resolved key in `query` and each card text
before it cuts a card to the card bound. A rerank request MUST NOT carry a
rubric.

#### Scenario: The objective is the rerank query

- **WHEN** a search call supplies the patterns `retry` and the objective `find the retry budget`
- **THEN** the request `query` is `find the retry budget`
- **AND** `documents` holds one text for each card, in card-key order

### Requirement: A rerank rank call follows the decision-lane secrecy rules

A rank call served by a rerank model MUST follow these `decision-models`
requirements. The rerank provider's key MUST be the protected key.

- `Served model identities cannot contain the credential`
- `Decision calls never expose a secret`
- `Ranked tools protect the decision key in returned presentation`
- `Protected locators need not round-trip to read`

#### Scenario: A rerank response echoes the key in its model id

- **WHEN** a rerank response names a served model that contains the rerank provider's resolved key
- **THEN** that request is unavailable
- **AND** neither the id nor the key reaches logs, results, or `display.rerank`

#### Scenario: A search excerpt contains the rerank key

- **WHEN** a ranked search result holds a source line that contains the rerank provider's resolved key
- **THEN** the card, the inline text, the artifact, and the replay hold the protected replacement

## MODIFIED Requirements

### Requirement: Search matches titles and conversation text, case- and typo-tolerantly

Chat search MUST match the Chats of a user by title and by the text content of user and assistant turns. It MUST combine full-text matching (`simple` configuration, `websearch_to_tsquery` semantics) with trigram matching (`word_similarity`). A search of all Chats MUST omit a subagent, as `subagents` defines. A search of one named Chat MUST search it. Case differences, some inflections, typos, and partial words then still find the Chat.

Synthetic structural role labels that format snippets MUST NOT match or affect rank. Literal occurrences of those words in a title or a user or assistant message body MUST stay searchable. Chat search MUST NOT detect a language. Matches MUST behave the same for English, Russian, Spanish, and mixed-language content.

#### Scenario: Exact title in different case

- **WHEN** a user searches the exact title of one of their Chats in all-lowercase, a Cyrillic title included
- **THEN** that Chat is returned

#### Scenario: Typo'd content term

- **WHEN** a user searches a content word with a small typo or as an incomplete prefix
- **THEN** the Chat that contains the correct form is returned through the trigram leg

#### Scenario: Blank query

- **WHEN** the web palette submits an empty or whitespace-only query
- **THEN** the result is an empty list and no table scan occurs
- **AND** a `search` call with an empty `query` instead returns `invalid_input`, as `search-tool` defines

#### Scenario: Synthetic role label does not match

- **WHEN** a user searches `user` or `assistant` and those words occur only as synthetic chunk role labels
- **THEN** the Chat is not returned and its labels do not affect the rank

#### Scenario: Synthetic role-label prefix does not match

- **WHEN** a user searches a prefix such as `assis` that occurs only within a synthetic chunk role label
- **THEN** the Chat is not returned and the trigram substring path does not add the label to the rank

#### Scenario: Synthetic role-label typo does not match

- **WHEN** a user searches a small typo such as `assistnt` that is similar only to a synthetic chunk role label
- **THEN** the Chat is not returned and the trigram fuzzy path does not add the label to the rank

#### Scenario: Literal role word remains searchable

- **WHEN** a user searches `assistant` and that literal word occurs in a title or a user or assistant message body
- **THEN** the Chat is returned through the title or content match path

#### Scenario: A subagent is searched by name only

- **WHEN** a word occurs only in a subagent
- **THEN** a search of all Chats does not return it, and a search of `chat://<id>` of that subagent does

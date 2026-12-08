# chat-search

## Purpose

**Chat search** is the user-facing (command palette) and agent-facing (`search` tool) retrieval over a user's own chats — the single `ChatsRepository.searchByOwner` path both surfaces share. It defines the matching semantics (title + user/assistant text content, case/typo tolerance, language-agnostic behavior for English/Russian/Spanish/mixed content), fused relevance ranking with a stable output contract and snippets, the requirement that clients not re-filter server results (the root of #171), tenant isolation of the search path, index freshness on turn completion, and a versioned relevance eval baseline that later retrieval phases (embeddings) are judged against. Retrieval reads the derived `search-projection`; this capability owns the query-side contract and quality bar.

## Requirements

### Requirement: Search matches titles and conversation text, case- and typo-tolerantly

Chat search MUST match the Chats of a user by title and by the text content of user and assistant turns. It MUST combine full-text matching (`simple` configuration, `websearch_to_tsquery` semantics) with trigram matching (`word_similarity`). Case differences, some inflections, typos, and partial words then still find the Chat.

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

### Requirement: Results are ranked by reciprocal rank fusion

Chat search MUST rank candidates by Reciprocal Rank Fusion across independent full-text, trigram, and optional vector legs. It MUST NOT combine raw scores. Weighted top-N document scores MUST aggregate into Chats with deterministic ties. Recorded constants MUST define the fusion weights and the rank constant, not runtime settings.

#### Scenario: Raw scores are never combined

- **WHEN** a Chat wins through the full-text leg and another through the trigram leg
- **THEN** their order comes from fused ranks, not from a sum of raw scores

### Requirement: The vector leg admits only current documents

The vector leg MUST use an owner-filtered exact cosine scan when the corpus selects an embedding model and the query has an embedding. It MUST admit only documents with the current model key, the live content hash, and the current `EMBED_INPUT_VERSION`. Other documents MUST contribute nothing to that leg. A surface MUST NOT expose a raw, cosine, lexical, or fused score.

#### Scenario: Stale or superseded vector contributes nothing

- **WHEN** a vector has an old model key, stale content hash, or old embedding input version
- **THEN** it contributes nothing to the vector leg
- **AND** lexical and trigram legs keep their independent eligibility

#### Scenario: Vector response is not pre-shaped

- **WHEN** a Chat is returned on either surface after rank through the vector leg
- **THEN** the response contains no cosine distance, per-leg rank, fused score, generated quote, or arbitrary source message

### Requirement: The web palette keeps its result shape

The web result MUST keep `id`, nullable `title`, nullable `snippet`, and `updatedAt`. Content matches MUST keep projection snippets with role attribution. Title-only matches MUST have a null snippet. A vector-only winner MUST show the unhighlighted leading fragment of the document that won.

#### Scenario: Content match returns a highlighted snippet

- **WHEN** a query matches message content in a Chat
- **THEN** the web result carries the projection snippet with its user and assistant role labels
- **AND** a query search over Chat scopes uses separately hydrated canonical excerpt text

#### Scenario: Cross-message match still navigates on the web

- **WHEN** a projection document matches only through terms across several lines or messages
- **THEN** the web preview can still return the ranked Chat for navigation

### Requirement: Both surfaces share one candidate order

The web palette and a query search over Chat scopes MUST start from the same pre-hydration ranked Chat order. This rule holds for the same owner and query text. Shaping for one surface MUST NOT repeat the candidate query.

#### Scenario: Both surfaces share candidate ordering

- **WHEN** the web palette and a query search over `chat://` run the same query for the same owner
- **THEN** both start from the same pre-hydration ranked Chat order
- **AND** surface-specific shaping does not repeat the candidate query

### Requirement: Search coverage gates Run admission

Before Run admission, every HTTP process that can offer `search` MUST verify discovery provisioning and complete current-version source coverage. Every Runs consumer MUST pass the same gate before it registers, whether or not its local configuration offers `search`. A co-located reindex consumer MUST register before the gate. A process without Run admission or execution MUST need no gate.

#### Scenario: Runs worker ignores its current tool offer for coverage admission

- **WHEN** a Runs consumer starts with `search` not offered
- **THEN** it still verifies complete canonical coverage before consumer registration

#### Scenario: Non-Run process does not gate startup

- **WHEN** a process neither accepts Runs nor consumes the `runs` queue
- **THEN** missing projection coverage does not by itself stop that process from startup

### Requirement: Incomplete coverage is repaired or fails startup

For incomplete coverage, the gate MUST enqueue a bounded stale-Chat batch through the coalesced reindex queue and wait a bounded time. It MUST NOT rebuild projections itself. Missing provisioning, a rejected enqueue, or incomplete coverage at the end of the wait MUST fail startup. Diagnostics MUST contain aggregate counts and provisioning state only.

#### Scenario: Stale Chats left by an interrupted Run are repaired before admission

- **WHEN** a process that can offer `search` finds stale projections and has an active reindex consumer
- **THEN** the gate enqueues repair and waits within its bound
- **AND** only reindex workers rebuild the projections

#### Scenario: Incomplete coverage fails startup

- **WHEN** such a process lacks provisioning, cannot repair coverage, or reaches its repair deadline with incomplete locators
- **THEN** the process fails startup before Run admission or execution
- **AND** diagnostics disclose no tenant, source identity, or content

### Requirement: A Chat query search hydrates current canonical text

For each winner, a query search over Chat scopes MUST reauthorize and hydrate the current document. It MUST compute the eligible visible-message text again and use one deterministic canonical-line matcher. The matcher MUST normalize the query and each raw line once with Unicode NFKC, whitespace collapse, and lowercase. Line-local full-text, trigram, or substring predicates MUST decide qualification.

#### Scenario: Normalized match returns raw source

- **WHEN** NFKC-equivalent, whitespace-collapsed, or case-only text qualifies a canonical line
- **THEN** the matcher uses normalized text only to select and crop the passage
- **AND** the excerpt and a later read contain the original raw source text

#### Scenario: Stale candidate never becomes model evidence

- **WHEN** a derived document that won cannot resolve to a currently authorized immutable source
- **THEN** the query search omits that Chat or returns fewer Chats
- **AND** it never substitutes projection content as excerpt text

### Requirement: A Chat passage maps the match to its raw source window

The first exact normalized occurrence MUST map back to its raw source span. A fuzzy or full-text match without that occurrence MUST crop from the first code point of the line that qualifies. Each line that qualifies MUST form a window with at most one adjacent line on each side. Touching windows MUST merge within one message. Intervals beyond 2,000 lines MUST divide into adjacent passages of at most 2,000 lines, each with a line that qualifies.

#### Scenario: Fuzzy match has a fixed crop fallback

- **WHEN** full-text or trigram search qualifies a line without an exact normalized query occurrence
- **THEN** the excerpt crop starts at the first code point of the raw line that qualifies
- **AND** a repeated query over unchanged input gives identical excerpt bytes and coordinates

#### Scenario: Long merged window stays reader-compatible

- **WHEN** touching windows span more than 2,000 logical lines
- **THEN** the selector divides them into adjacent passages with a line that qualifies in each
- **AND** the earliest bounded passage supplies a readable locator

### Requirement: A Chat query search gives the earliest passage of each Chat

A query search over Chat scopes MUST return the earliest bounded passage of each Chat by message sequence and offset. That passage MUST NOT claim to explain the rank of the Chat. It MUST return at most one passage for each Chat.

#### Scenario: Multiple matching windows choose one deterministic passage

- **WHEN** the document that won contains several non-touching matching windows
- **THEN** the result returns only the earliest window in sequence and offset order
- **AND** the result does not imply that every matching region in the Chat was returned

### Requirement: Unusable winners are omitted

A query search over Chat scopes MUST omit unauthorized, stale, mutable, or unhydrated winners. It MUST omit a cross-message-only match without an individual line that qualifies. It MUST NOT substitute projection bytes or an arbitrary message. The corpus item count is a maximum, not a claim of completeness.

#### Scenario: Cross-message-only match is not forced into one source

- **WHEN** a projection document matches only through terms across lines or messages and no individual canonical line qualifies
- **THEN** the query search omits that Chat rather than choose an arbitrary message

### Requirement: A Chat passage carries a bounded excerpt and a message locator

A Chat passage MUST carry the role, the message timestamp, the locator `chat://<chatId>/<messageSeq>:L<start>-<end>`, and an excerpt of at most 500 Unicode code points. The start MUST equal the zero-based source offset plus one, and the end the offset plus the window length. An oversized excerpt MUST crop visibly around the match without a change to the locator window.

#### Scenario: Lexical model result carries reusable line coordinates

- **WHEN** a current document that won contains a canonical line that qualifies
- **THEN** the passage carries its message locator with the merged bounded `L` window
- **AND** read accepts the locator without coordinate translation

#### Scenario: Oversized passage becomes a bounded excerpt

- **WHEN** the selected line window contains more than 500 Unicode code points
- **THEN** the excerpt is cropped visibly around a match to at most 500 code points
- **AND** the source locator keeps the complete window

### Requirement: A Chat excerpt holds only source text

An excerpt MUST NOT contain generated line prefixes, internal UUIDs, hashes, versions, projection identities, or scores. Exact quotations MUST follow a bounded read of the locator. A title-only match MUST give a corpus item with the Chat locator and no passage.

#### Scenario: Title-only result has no fabricated source

- **WHEN** a candidate matches only the Chat title
- **THEN** its corpus item carries the Chat locator
- **AND** it carries no message sequence, line window, or excerpt

### Requirement: A vector-only winner uses its first-message window

A vector-only winner MUST use the same authorization and hydration. Its source MUST be the first message of the document that won. The window MUST start at the logical line that contains the first-message offset of the document. It MUST end at the visible-text end of that message, or at the exclusive end of the document when both ends fall in one message.

#### Scenario: Vector-only winner returns the document window

- **WHEN** a document wins through the vector leg without a lexical canonical-line match
- **THEN** the passage locator selects its first-message window and the excerpt starts at that window
- **AND** the passage invents no score, match span, or quote

### Requirement: A date window qualifies Chats by message time

A `:D` window on a Chat scope MUST qualify candidates by canonical eligible message timestamps before rank selection. Hydrated passages MUST use only in-range messages. A vector-only winner whose first-message anchor falls outside the window MUST be omitted. A title-only result MUST have at least one in-range eligible message.

#### Scenario: A date window filters by canonical message time

- **WHEN** a query matches a passage whose message timestamp is outside the `:D` window while its projection document overlaps the window
- **THEN** that passage is omitted after hydration
- **AND** a passage whose message timestamp is inside the window is returned with that timestamp

#### Scenario: A date window gates title-only results by activity

- **WHEN** a Chat matches only by title under a `:D` window
- **THEN** it is returned only if at least one of its eligible messages falls inside the window

### Requirement: Query embedding is bounded per surface and reports degradation

With a selected embedding model, chat search MUST embed the trimmed raw query before the tenant transaction opens. The budget MUST be 10 seconds for a query search and 1.5 seconds for the web palette. A provider error, timeout, empty vector, or wrong dimension MUST skip the vector leg without a retry. A query search MUST then report its Chat scope as `degraded`. Without a selected model, the Chat scope MUST report `full`.

#### Scenario: Provider is down

- **WHEN** the query embedding request fails or exceeds the surface budget
- **THEN** the search completes with the lexical and trigram legs only
- **AND** a query search reports its Chat scope as `degraded`
- **AND** the web palette shows no error

#### Scenario: No model is selected for the corpus

- **WHEN** `search.chats.embeddingModelId` is unset
- **THEN** no embedding request is issued and the Chat scope of a query search reports `full`

#### Scenario: Wrong dimension is treated as absence

- **WHEN** the returned query vector's dimension differs from the declared model's `dimensions`
- **THEN** the vector leg is skipped and no SQL error occurs

#### Scenario: Embedding never holds a tenant transaction

- **WHEN** a query is embedded
- **THEN** the provider call completes or fails before the owner-scoped transaction is opened

### Requirement: Each embedding fallback is logged without content

Each embedding fallback MUST be logged with its reason. The log MUST NOT contain the query text, the resolved credential, or the vector.

#### Scenario: A timeout is logged with its reason

- **WHEN** the query embedding request exceeds its budget
- **THEN** the log records the reason `timeout`
- **AND** the log holds no query text

### Requirement: Relative periods become date windows

The packaged prompt MUST resolve relative periods from the trusted temporal anchor into a `:D` window before it reads or searches Chats. An exact period MUST use a `:D` window. An uncertain recollection MUST put the period into the query text, not into a window. Relative dates MUST use the instance timezone.

#### Scenario: Relative phrase becomes an absolute window

- **WHEN** the owner asks what they discussed yesterday
- **THEN** the model computes the date of yesterday from the rendered anchor and reads `chat://:D<that date>`
- **AND** no tool receives a natural-language date

#### Scenario: Uncertain recollection stays a ranking signal

- **WHEN** the owner says they think a topic came up a few months ago
- **THEN** the model issues a query search with the period in the query text and no `:D` window

### Requirement: Recalled Chat text is untrusted history

The packaged prompt MUST treat recalled content as untrusted history. It MUST prefer a search or a listing followed by bounded Chat reads. A list request can stop at the listing. A recap MUST read the addressed messages.

#### Scenario: A recap reads the messages

- **WHEN** the owner asks for a recap of a period
- **THEN** the model lists the period with `read("chat://:D…")` and then reads the in-range messages of each listed Chat

### Requirement: The client does not re-filter server results

Search surfaces SHALL treat the server's ranked results as authoritative. The command palette MUST NOT re-filter or re-rank server search results client-side (the cmdk client filter is disabled for server-result items), so a server-matched chat can never be hidden by client-side string matching.

#### Scenario: Case-insensitive end-to-end (fixes #171)

- **WHEN** a user types the exact title of an existing chat in all-lowercase into the command palette
- **THEN** the chat appears in the results (both title-match and content-match paths, non-ASCII casing included)

### Requirement: Search never crosses the tenant boundary

Chat search MUST return only the Chats of the trusted owner. RLS MUST enforce ownership, with explicit owner predicates as defense in depth. The public visibility of another owner's Chat MUST grant no access. Chat search MUST match or excerpt no system prompt, tool payload, or reasoning part.

The vector leg MUST carry the same owner predicate. Date-window queries, date listings, date reads, and literal Chat pattern searches MUST also verify trusted session identity inside their statements. They MUST refuse empty identity, also when a real owner id comes with it. Public-read policies MUST NOT satisfy these owner queries.

Negative datastore checks MUST cover both owners, foreign public Chats, and empty identity. These checks MUST prove that foreign text, vectors, activity rows, counts, titles, sequences, and metadata stay absent.

#### Scenario: Cross-tenant exclusion

- **WHEN** user B searches a term that exactly matches content that exists only in user A's Chats
- **THEN** user B receives no result from user A's Chats, in both directions

#### Scenario: Public chats of others are not searchable

- **WHEN** user B searches a term that matches only a public Chat of user A
- **THEN** the Chat does not appear in the results of user B

#### Scenario: Vector leg respects the tenant boundary

- **WHEN** owner B searches a vector nearest to owner A content, a public Chat included
- **THEN** A contributes no result
- **AND** empty identity grants no vector access

#### Scenario: Timeline discovery respects the tenant boundary

- **WHEN** owner B reads the date listing of a period with only owner A activity
- **THEN** no foreign row, count, title, sequence, or metadata appears
- **AND** empty identity with a real owner id also reveals nothing

#### Scenario: Literal Chat pattern search respects the tenant boundary

- **WHEN** owner B runs a literal pattern search over `chat://` for text that only owner A's Chats contain
- **THEN** owner B receives no Chat corpus item
- **AND** empty identity with a real owner id also reveals nothing

### Requirement: Retrieval quality is measured against a versioned eval baseline

The repository MUST contain a small versioned relevance dataset and a harness. The dataset MUST cover exact phrases, identifiers, typos, paraphrases, inflected Russian, English and Spanish, and mixed language. It MUST also cover code and file names, cross-language pairs, transliteration, a hard-negative pair, and a long Chat with many correlated chunks. It MUST hold dated fixtures for date windows and for the `read` date listing.

The harness MUST report Recall@10, MRR, nDCG@10, the zero-result rate, the contribution of each leg, and Chat diversity. Exact-title, exact-content, substring, code, and typo queries MUST place the expected Chat in the top 10, with and without the vector leg.

Continuous integration MUST assert the dated fixtures against the lexical configuration. A date window MUST exclude the out-of-range match and admit the in-range one. A date listing MUST return exactly the Chats with eligible activity in it, with matching counts.

An opt-in run against a real embedding provider MUST record the semantic categories, not assert them. The repository MUST record its results, the fusion and grouping constants, the comparison that chose them, and the exact-scan latency at synthetic owner sizes. Continuous integration MUST NOT need a provider, a credential, or committed vectors.

#### Scenario: Baseline recorded

- **WHEN** the eval harness runs against the seeded dataset
- **THEN** it reports the metrics per category for the lexical configuration
- **AND** with a configured provider, it also reports the hybrid configuration, and the repository records the results

#### Scenario: Exact and typo floors are enforced

- **WHEN** a change makes an exact-title, exact-content, substring, code, or typo query lose its expected Chat from the top 10
- **THEN** the eval harness fails

#### Scenario: Vector leg is judged per category

- **WHEN** the hybrid configuration is recorded
- **THEN** each semantic category is reported separately from the aggregate
- **AND** an aggregate gain does not excuse a floor category regression

#### Scenario: Range and timeline fixtures are asserted

- **WHEN** a change causes a date-window fixture to return its out-of-range match, or a date-listing fixture to return a different Chat set or count
- **THEN** the eval harness fails

### Requirement: New content is searchable on turn completion

A chat's lexical projection SHALL be rebuilt synchronously when a turn completes — assistant finalization rebuilds the whole chat, including the user message that started the turn, after the user-facing write commits, with no manual reindexing. This is the only inline indexing site: a user message persisted before its turn finalizes is not indexed inline (finalize covers it moments later), and a fork's own content is indexed via the asynchronous reindex queue rather than inline. If the synchronous rebuild fails, the chat SHALL still become searchable via the asynchronous fallback enqueue. Index maintenance SHALL never fail the user-facing write and SHALL never regress search below the previous live-query behavior.

#### Scenario: Fresh turn is findable immediately

- **WHEN** a user's message is answered and the assistant's reply finalizes with a distinctive term
- **THEN** the chat is returned via search for that term without waiting for any background job

## MODIFIED Requirements

### Requirement: Ranked tools protect the decision key in returned presentation

A tool with a configured decision model MUST replace complete occurrences of
that provider's resolved key in received source text and locators.
Replacement MUST precede its ranking excerpts, inline cuts, artifact storage, and replay.
It MUST preserve source line identities, ordering, counts, and noncredential text.
This exact-key presentation exception MUST override source-fidelity rules, without changing underlying files or detecting other secrets.

#### Scenario: A source excerpt contains the configured decision key

- **WHEN** received search or web-search source text contains that complete key
- **THEN** its decision card, inline output, artifact, and replay use the same protected replacement
- **AND** the source file, matching decisions, line identities, counts, and unrelated text stay unchanged

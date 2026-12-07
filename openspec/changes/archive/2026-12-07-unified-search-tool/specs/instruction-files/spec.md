## MODIFIED Requirements

### Requirement: A Knowledge locator loads the chain within its Space

A `read`, `edit`, or `write` with a `kb://<spaceId>/<relative path>` locator MUST load the same candidate chains and selection rules. The chains MUST run from the Space root through the touched directory. The load MUST NOT consider directories above that root, the operator's `knowledge.root`, its host ancestors, or another Space.

If the locator names an existing directory, that directory MUST be the touched directory. Otherwise, the locator's parent directory MUST be the touched directory. If the Knowledge resolver refuses a candidate as a symbolic link, the load MUST skip it and continue its chain.

Space resolution and each candidate probe MUST use the Run owner's identity through the owner-scoped Knowledge resolver. Another owner's Space, an absent Space, or an unavailable Space MUST load nothing, probe nothing, and record no audit event.

The load MUST label and key each selected candidate by its logical locator `kb://<spaceId>/<relative path>`. The Knowledge locator formatter MUST supply its percent-encoding. The locator MUST be the item's `path` and seen key. Host paths MUST NOT appear in the item's text, payload, metadata, audit events, or owner chip.

The load MUST read each selected candidate through native `read`, with its `kb://` locator and bounded `:raw:L<from>-<to>` pages. These pages MUST use the canonical selector spelling and system origin `instructions`. The `read` permission group MUST evaluate them exactly as it evaluates a host candidate.

The load MUST occur only if the Space identifier already uses the Knowledge locator formatter's canonical lower-case form. An identifier with an upper-case letter MUST load nothing, probe nothing, and record no event. The model's requested read MUST continue normally with the model's spelling.

Groups, labels, seen keys, and each candidate page read MUST use that one lower-case Space identifier. The `read` group MUST evaluate the instruction load under the same locator as the model's read of that candidate.

A bundle with a Knowledge candidate MUST include the closed Knowledge untrusted-content notice from `knowledge-tools` exactly once. A bundle with only host-path candidates MUST NOT include it.

A model `kb://` trigger MUST NOT cause an accepted-turn load. Workspace entry MUST NOT cause an accepted-turn load for a Space, because a Space has no Workspace binding. An admitted `kb://` prompt import MUST load its Space chain on its accepted turn. If the Knowledge resolver refuses that import as a symbolic link, the import MUST load nothing and its marker MUST stay literal.

One step's host-path and `kb://` triggers MUST resolve into at most one item. The item MUST place Machine instruction files and their import subtrees first. Those subtrees MUST include the directory chains that their imports activate. Independent Knowledge directory chains MUST follow that tier, then independent Machine directory chains. Each directory chain MUST start at its broadest directory, with a base file before its local file.

#### Scenario: A read in a Space loads that Space's chain from its root

- **WHEN** the model reads `kb://<space>/notes/lore/x.md` and `<space>/CLAUDE.md` and `<space>/notes/lore/AGENTS.md` exist
- **THEN** one bundle carries `kb://<space>/CLAUDE.md` then `kb://<space>/notes/lore/AGENTS.md`
- **AND** no host path names either file

#### Scenario: A file above the Space root is never loaded

- **WHEN** the resolver finds a Space under the operator's `knowledge.root`
- **AND** a candidate chain name also exists above that Space root
- **THEN** the bundle carries no file from outside that Space root

#### Scenario: Another owner's Space loads nothing

- **WHEN** one owner's Run reads `kb://<other-owner-space>/notes/x.md` in another owner's Space
- **THEN** the load produces no instructions item, probes no candidate in that Space, and records no event with origin `instructions`

#### Scenario: A search hit does not trigger

- **WHEN** a `search` result names a `kb://` file that holds a candidate chain name
- **THEN** the load produces no instructions item for that result

#### Scenario: The bundle names logical locators only

- **WHEN** a step loads candidates from a Space
- **THEN** the item text and `files` payload carry `kb://<spaceId>/<relative path>` values
- **AND** no host path appears in the text, payload, metadata, or audit events

#### Scenario: An upper-case Space identifier is not a trigger

- **WHEN** the model calls `read("kb://<Space>/notes/x.md")` with an upper-case Space identifier
- **AND** that Space holds `CLAUDE.md`
- **THEN** the load produces no instructions item, probes no candidate in that Space, and records no event with origin `instructions`
- **AND** the model's requested read still runs and returns the named file

#### Scenario: A Space bundle carries the Knowledge notice once

- **WHEN** one step loads candidates from a Space, with or without host-path candidates
- **THEN** the item includes the closed Knowledge untrusted-content notice exactly once
- **AND** a bundle of host-path candidates only carries no such notice

#### Scenario: An admitted Knowledge prompt import is the accepted-turn exception

- **WHEN** an unbound Chat admits a `kb://<space>/notes/lore/x.md` prompt import and `<space>/CLAUDE.md` and `<space>/notes/lore/AGENTS.md` exist
- **THEN** the Space chain loads on that accepted turn
- **AND** a model `kb://` trigger or Workspace entry does not produce an accepted-turn load for that Space

#### Scenario: A candidate page uses the canonical spelling

- **WHEN** a step loads `kb://<space>/CLAUDE.md`
- **THEN** its first page read is `kb://<space>/CLAUDE.md:raw:L1-2000`
- **AND** the `read` group evaluates that exact text

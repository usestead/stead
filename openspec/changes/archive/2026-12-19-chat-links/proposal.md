## Why

A Chat that opens or reviews a pull request keeps no record of it. The Session details
**Changes** section is still a demo row ([#1356](https://github.com/usestead/stead/issues/1356)),
and [#2331](https://github.com/usestead/stead/issues/2331) cannot detect PRs automatically until
there is a store to write them to. GitHub pull request monitoring shipped
([#2310](https://github.com/usestead/stead/issues/2310)), so Stead can already read a PR's state
with the installation token. What is missing is the association itself.

## What Changes

- A new Chat-owned record, the **Chat link**, says that one Chat worked on one external item.
  This change admits one kind of item: a GitHub pull request URL,
  `https://github.com/<owner>/<repo>/pull/<n>`. The record keeps the URL as first added and a link key, the URL with lowercase owner and
  repository, so two spellings make one link. Text columns let a later change admit issues or
  other URLs without a new table.
- Two new tools, `link({ path })` and `unlink({ path })`, let the assistant add and remove a
  Chat link in its own Chat. Linking an existing link changes nothing and succeeds.
- The owner lists, adds, and removes the links of a Chat through the API and in the **Changes**
  section, which replaces the demo row.
- Writes run under the Chat lock, so an archived Chat refuses them and the 50-link cap holds
  under concurrent adds.
- When the GitHub token is configured and `read` admits the PR, each row shows the PR title,
  number, state, added and deleted lines, and the CI rollup. Otherwise the row shows the URL and
  the number only.
- A link is ownership data only. It does not start a monitor, wake the Chat, or authorize any
  read ([#2265](https://github.com/usestead/stead/issues/2265)).
- An owner fork, a shared fork, and a public share receive no links.

## Non-goals

- Detection of PRs from `gh pr create` output, a Worktree branch, or a peer executor's report.
  [#2331](https://github.com/usestead/stead/issues/2331) owns it and writes into this store.
- Links to issues, Chats, or other URLs. Chat-to-Chat lineage belongs to the subagent
  contract ([#1754](https://github.com/usestead/stead/issues/1754#issuecomment-7851103627)).
- Repositories, changed files, jobs, and monitors in the **Changes** section. They derive from
  data Stead already stores and need no link.
  [#1356](https://github.com/usestead/stead/issues/1356) stays open for its changed-files half.
- An action that starts a monitor from a link.
- GitHub Enterprise hosts.

## Assumptions

- A Chat holds at most 50 links. The cap bounds a model loop; no current use comes near it.
- Status is read with one GraphQL query for all links of a Chat, at most once per Chat per
  minute in each API process, because the installation token's budget is shared with every owner's monitors.
  [#2267](https://github.com/usestead/stead/issues/2267#issuecomment-7596356439) measured one
  point for a compact batch by node id; the aliased query by owner, repository, and number is
  unmeasured, and layer 2 records its cost.

## Capabilities

### New Capabilities

- `chat-links`: the Chat link record, the `link` and `unlink` tools, the owner API, the
  status projection, and fork and share isolation.

### Modified Capabilities

None. The **Changes** section has no canonical spec yet. The archive refusal for links is stated
in `chat-links`, because [`item-archive`](../../../specs/item-archive/spec.md) is enforced per
route and archive does not stop a live Run.

## Impact

- `apps/api`: one new tenant table under forced RLS with a migration, two tools with packaged
  descriptions, owner routes under `/chats/:chatId/links`, the regenerated OpenAPI client, and
  a status read through `apps/api/src/github`.
- `apps/web`: the Session details **Changes** section and its stories.
- `docs/product/glossary.md`: the terms **Chat link** and **Link key**.
- `apps/api/stead.config.jsonc.example`: `link` and `unlink` allow groups. An existing
  installation must add them, or the tools return `no_allow`.
- `docs/product/reference/tools/`: `link.md` and `unlink.md`.
- `docs/product/threat-model.md`: the installation-token entry gains Chat link status and its
  budget use.
- No new dependency.

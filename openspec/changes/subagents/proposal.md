# Proposal

## Why

An assistant that must read twelve files, check three hosts, and draft a report does all of it in one
Chat. Each result stays in that Chat's context until a compaction, and nothing runs in parallel.
Every reference harness that Stead ranks first can delegate a bounded task to a child agent
([#765](https://github.com/usestead/stead/issues/765)). Stead already ships the hard half: a Run can
write to another Chat, and the final reply of the turn it starts comes back without a second call
([`chat-messaging`](../../specs/chat-messaging/spec.md)). A Run only lacks a way to create the other
Chat.

## What Changes

- A new tool, `task({ title, prompt })`, creates a **subagent**: a Chat that belongs to the same
  owner, starts in the Workspace and Project of the Chat that spawned it, and gets the prompt as its
  first written message. The tool returns the locator of the new Chat at once.
- The answer uses the shipped paths. The final reply returns as a fallback relay, a failed or expired
  Run returns a failure notice, `read chat://<id>` inspects the work, and `write chat://<id>` gives
  the subagent more work with its context intact.
- The subagent learns from its first message that it is a subagent, which Chat spawned it, and that
  its final reply is its result.
- The permission mode of the spawning Run is the ceiling of the subagent until the owner sends there.
  A subagent never gets more authority than the Run that created it.
- Three bounds: a subagent cannot spawn, a Chat has at most `runs.maxLiveSubagents` subagents with a
  live Run, and each spawn is charged to the shipped write chain, which must keep a place for its
  answer.
- `stop` accepts the locator of a subagent of the current Chat and stops its live Run, unless the owner
  started that Run.
- Subagents stay out of the Chat list, the assistant's Chat listings, the recency digest, and default
  Chat search. A **Subagents**
  section in Session details lists them with their state. A subagent's page names the Chat that
  spawned it.
- An optional `defaults.subagentSelector` gives subagents a model or model role of their own.

## Non-goals

- A `yield` tool with a validated output schema, and a `needs_input` state. The final reply is the
  result here, as in OMP's unstructured mode. Both stay on
  [the map](https://github.com/usestead/stead/issues/1754).
- A subagent as a background job, and `wait` on one. A turn that ends while subagents run completes,
  and each result starts the next Run, as a background job's does.
- A model or role argument on `task`. The assistant has no catalog of roles to choose from yet.
- Agent definition files ([#1619](https://github.com/usestead/stead/issues/1619)), a worktree per
  subagent ([#1727](https://github.com/usestead/stead/issues/1727)), a spawn that forks the parent's
  context ([#1625](https://github.com/usestead/stead/issues/1625)), and peer agents as executors.
- A cost tree or a budget ([#170](https://github.com/usestead/stead/issues/170)). Each subagent's
  usage is on its own replies, as in any Chat.
- A second stage of Stop ([#2468](https://github.com/usestead/stead/issues/2468)). Stop ends one Run.

## Assumptions

- On 2026-12-31 Leo named subagents as a focus, delegated contract decisions, and asked not to be
  consulted. This proposal therefore settles the open questions of
  [#1763](https://github.com/usestead/stead/issues/1763) and
  [#1764](https://github.com/usestead/stead/issues/1764) for the first slice, and says so where it
  does. It replaces two recorded decisions for this slice: the validated `yield`, and the ledger
  before subagents.
- One installation's worker concurrency bounds real parallelism. The per-Chat limit protects one
  owner's other Chats, not the installation.

## Capabilities

### New Capabilities

- `subagents`: the `task` tool, the child Chat it creates, authority, bounds, the first message, stop,
  isolation, visibility, and the owner surfaces.

### Modified Capabilities

- `chat-messaging`: a subagent without an owner-started Run accepts Chat-to-Chat messages under the
  mode of its spawning Run.
- `resource-monitoring`: a monitor of such a subagent uses the same mode.
- `background-jobs`: `stop` accepts the locator of a subagent.
- `tool-calling`: `stop` is available with `task` too.
- `conversation-reads`, `chat-recency-digest`, `chat-search`: lists and a search of all Chats omit
  subagents.

## Impact

- `apps/api`: four nullable columns on `chats` with a migration, the `task` tool and its packaged
  description, `stop` for a Chat locator, a spawn service beside the Chat writer, the first-message
  template, list and search filters, one owner route, two configuration keys, and the regenerated
  clients.
- `apps/web`: the Subagents section, the spawned-by line on a subagent's page, and the tool row.
- Documentation: an operator page, tool references, the glossary, and the threat model.

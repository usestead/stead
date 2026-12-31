# Proposal

## Why

The composer accepts `/rename`, `/compact`, and `$skill`, and nothing in the web client says so. An owner must
know each name and type it exactly. A wrong command name is sent as a message, and a wrong skill name gives a
failure item after the send. A skill of the bound Workspace is in no list at all: `GET /api/v1/skills` shows
the skills of the operator only.

## What Changes

- `/` at the start of the message offers the commands of the Chat, with their arguments. `$` offers the skills
  that a send in this Chat can load. A choice changes the draft and never sends it.
- An owner route lists the skills that a mention can load: those of the operator, and with a Chat also those of
  its bound Workspace. It returns names, descriptions, and origins, and no host path.
- The web client and the API use one parser for a skill mention, so the list opens exactly where a send would
  see a mention.

## Non-goals

- Completion of `@` prompt imports, Chats, or files.
- New commands, and commands that a plugin adds
  ([#1489](https://github.com/usestead/stead/issues/1489)).
- Skills of an MCP server ([#772](https://github.com/usestead/stead/issues/772)).
- The skills of a checkout that a new Chat will start in. They show after the Chat exists.
- Completion in Telegram.

## Assumptions

- Leo delegated contract decisions on 2026-12-31 and asked not to be consulted. The design settles the open
  questions and names them.
- The research read source and ran probes in Chromium 155 with `@base-ui/react` 1.6.0. Safari, Firefox, an IME,
  and a screen reader were not tested.

## Capabilities

### New Capabilities

- `composer-completion`: when the list opens, what it holds, the keys, and what a choice changes.

### Modified Capabilities

- `agent-skills`: an owner can list the skills that a mention can load.

## Impact

- `apps/api`: one owner route, one flag on the snapshot of the Machine skills, and regenerated clients. The
  mention parser moves to a shared package.
- `apps/web`: the list in the composer, and one query.
- `packages/ui`: an `anchor` for the popover.
- Documentation: the reference page of the composer behavior, the operator page of the skills, and the threat
  model.

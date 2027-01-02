# Design

## Context

The composer is one controlled textarea. Enter sends, or steers while a Run is live. Mod+Enter queues. On a
touch keyboard Enter adds a line. The API alone parses commands
([chat-commands](../../specs/chat-commands/spec.md)), and only for a Chat that exists. The API also finds the
mentions, with a grammar that leaves out code, `\$`, and a `$` inside a word.

A Run composes its skills from the operator directories and three directories of the Workspace root. The
Workspace part comes through the Machine daemon in a bounded snapshot. Both parts work without a Run.

| Product         | Trigger                        |
| --------------- | ------------------------------ |
| [OMP][omp]      | `/`, `/skill:`                 |
| [OpenClaw][oc]  | `/`, and `$` outside code      |
| [Codex][codex]  | `/`, `$`                       |
| [T3 Code][t3]   | `/`, `$`, and no money amounts |
| [OpenCode][oco] | `/` at the start, `@`          |

In all five, Enter on a highlighted entry inserts it. OMP then also sends a slash name at the end of the draft,
and OpenClaw, Codex, and OpenCode can run a command from the list.

[omp]: https://github.com/can1357/oh-my-pi/blob/cc0344ea0a28453457f40cc813260dd86b13c4a9/packages/coding-agent/src/ui/composer/composer.tsx#L2308
[oc]: https://github.com/openclaw/openclaw/blob/f703d245243e6a4175d93d6fb94cf12e11f04c27/ui/src/components/composer-menu.ts
[codex]: https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/bottom_pane/skill_popup.rs
[t3]: https://github.com/pingdotgg/t3code/blob/e4d54e0b515ce0024cc0768c7252dff50d8a5e35/packages/shared/src/composerTrigger.ts
[oco]: https://github.com/anomalyco/opencode/blob/7daf7e7199f6a716636d9d0b8df023229cc12de8/packages/tui/src/component/prompt/autocomplete.tsx

## Goals / Non-Goals

**Goals:** the owner finds a command or a skill without leaving the keyboard, and a send never happens by accident. Each
list comes from the server, so a new command or a new kind of source needs no release of the web client.

**Non-Goals:** a rich-text composer, and one common route for all sources (D9).

## Decisions

### D1. Enter completes a part of a name, and sends a complete one

Enter and Tab insert the highlighted entry. When that entry already is the complete token, nothing is left to
insert, and Enter keeps its normal meaning. `/compact` and Enter thus work as today. A list that runs a command
from a part of its name can steer a live Run by accident, and one more key press costs less.

A list that says that skills are missing cannot know that `$deploy` is a complete name. That is also the list of a
new Chat with a chosen working directory. Enter then sends, until the owner
moves the highlight. Tab always chooses.

On a touch keyboard Enter adds a line, also while the list is open. A tap chooses.

### D2. One parser decides where a mention is

The code of `skill-mention.ts` and the name grammar move to `@workspace/runtime-safety`, where the web client
already takes the sanitizer from. It gains one function: the mention that the caret is after, also when its name
is not complete. A second parser in the web client would drift, and the list would then open inside a code block.
A probe scanned 100 KB in 6 to 11 ms, and in 71 ms at worst.

The token ends at the caret. The code regions come from the complete text, so a caret in a closed inline span
opens nothing. A span that the owner did not close yet is no code for the API, and the list opens there.

A command needs no parser. The rule is a `/` at index 0 and a caret inside the name.

### D3. One route lists the skills for a mention

`GET /api/v1/skills/mentions` returns `items` with `name`, `description`, and `origin` (`operator` or
`workspace`), and `complete`. With `chatId` it holds the skills of that Chat. A Chat that does not exist yet has
no Workspace, and the client leaves `chatId` out.

- It uses the same composition as a Run, so the precedence is the same. An unavailable entry is removed after
  that composition: a broken package of the Workspace also hides the operator package with its name in a Run.
- A manual-only package is in the list, because a mention loads it.
- Host paths and diagnostics stay out. The descriptions of a Workspace come from its files, so the client
  renders them as plain text.
- It reads a Workspace only after the checks of a Run in the mode `default`. A Run in the mode `bypass` keeps a
  root that the rules reject, and the list then lacks its skills. The mode is a choice for each send, so the
  route cannot know it.
- `complete` is false when a source was not read completely. The snapshot reads `.stead/skills` last, and that
  source has the highest precedence. An entry of an incomplete list can thus come from a lower source than the
  one that a Run takes, and the list says that something is missing.
- The work has a deadline of 10 seconds. The connector ignores its signal while it opens a session, so the
  route races the two. A full snapshot of a large Workspace needs more than 100 calls.
- It has the rate limit of the Git state route.

A Run can still reject a listed skill: the permission mode and the `read` rules decide when it loads. The list
is no permission.

**Alternative: `GET /api/v1/skills`.** Its contract is an inspection of the operator catalog with source paths,
diagnostics, and unavailable entries. The composer needs none of them, and it stays as it is.

### D4. The API lists the commands

`GET /api/v1/commands` returns `items` with `name`, `argument`, `description`, and `origin`. The parser of the
message route reads its names from the same table, so a listed command and a recognized one cannot differ. `origin` is `built-in` for both commands of today. The list is the same for each Chat. The client reads it when the Chat opens and not at the first `/`, because Enter on a part of a name sends it while there is no list.

The first version of this design made the commands a constant of the web client, because there were two. Leo
rejected that in his review: plugins will add commands ([#1489](https://github.com/usestead/stead/issues/1489)),
and a list that is compiled into the client cannot hold them. The result of a command has the same limit
today. A client that does not know the command of a result says only that the command completed.

The list holds commands only when a send would run them: the Chat exists, it is not archived, and the draft has
no attachment.

### D5. A listbox of our own, in a popover without focus

`Autocomplete` of Base UI can take a textarea with several overrides. While it is closed it takes the arrow
keys, and Escape clears the draft
([mui/base-ui#4245](https://github.com/mui/base-ui/issues/4245)). While it is open it hides the Send button from
assistive technology ([#6071](https://github.com/mui/base-ui/issues/6071)). It also sets the role `combobox`,
which HTML does not allow on a textarea. `cmdk` takes the arrow keys at all times.

The list is a `listbox` in the popover of the design system, which places it above the message field and
outside the card that cuts its overflow. The focus stays in the textarea. `aria-controls` and
`aria-activedescendant` name the list and the highlighted entry. The textarea keeps its role. A live region
says how many entries there are. The popup of Base UI has the role `dialog` and takes a press in the textarea as
one outside. The composer overrides both.

### D6. An insertion is one step of the undo history

The client inserts with `document.execCommand('insertText')`, which fires the normal `onChange`. Setting the
value of the field made Ctrl+Z do nothing in the probe. The method is deprecated and has no replacement. When
it returns `false`, the client sets the value.

### D7. Order and highlight

An entry matches by its complete name, the start of its name, and the start of a part after a hyphen. The order
of the list is that order, then the name. The first entry is highlighted, and each change of the token highlights
the first one again. The list scrolls and holds each match.

A match in a description would put an entry first that the owner did not type, and Enter would insert it. The
list without a filter shows each description, so a skill can still be found by reading.

### D8. Escape closes the list for that word

The list stays closed until the caret leaves the word or the trigger is typed again. A late answer of the route
does not open it. The handler marks the event as handled, so the shortcuts of the page do not act on it.

### D9. `@` searches the Workspace, and each kind of source keeps its own route

`GET /api/v1/chats/:id/paths?query=` returns `items` with `path` and `kind` (`file` or `directory`), and
`complete`. The commands and the skills are short lists that the client filters. A Workspace can hold 100,000
paths, so the server must filter them. A common route would need both modes and would wait for the slowest source.

- **Query.** Without a query it lists the root. A query that ends with `/` lists that directory. Another one searches at any depth below the directory that it names. The search is fuzzy: `chattr` finds `chat-transcript.tsx`. The letter case has no meaning.
- **One walk.** The daemon matches a pattern with its case and knows no letter classes. The route therefore asks
  once for all paths, keeps them for 30 seconds for that Chat and Workspace root, and filters them itself. A key
  then costs no call to the Machine. The process keeps the paths of at most 20 Chats.
- **Matching.** `fuzzysort` compares the name of the file and then its path, and its score gives the order. In a probe over the 6,600 files of this repository it put the expected file first for 8 of 9 queries, in at most 13 ms. Over the path alone it put other files before `chat-transcript.tsx` for `chattranscript`, `ufuzzy` found 4 of the 9, and `fzf` took up to 192 ms. A typo finds nothing. An index in the daemon with [fff](https://github.com/dmtrKovalenko/fff) can solve that later ([#2560](https://github.com/usestead/stead/issues/2560)).
- **Size.** The list has at most 50
  entries, and it says when there are more.
- **Bounds.** A walk ends after 50,000 entries or 5 seconds, which are the limits of the daemon, and the result
  then is not complete. This repository has 8,800 entries. The walk policy skips what `.gitignore` excludes. The
  client waits 150 ms after a key and shows the last entries until new ones come.
- **Checks.** The route opens the Workspace with the checks of D3. It leaves out each path that the `read` rules
  of the mode `default` reject, so that the list does not show that such a file exists. The checks run for each request, also when the
  paths come from an earlier walk.
- **No Workspace.** The list does not open. A relative target of such a Chat is prose in the API too.

A choice of a file inserts `@path` and a space. A choice of a directory inserts `@path/` and keeps the list open
on its contents. A path with a space or with a closing mark at its end becomes `@"path"`, because the grammar of
[import-markers](../../specs/import-markers/spec.md) ends a bare target there.

The marker grammar decides where the list opens, so `leo@example.com` and `@` in code open nothing. Its parser
moves to `@workspace/runtime-safety` as the one of D2 did.

## Risks / Trade-offs

- **A Workspace on a slow Machine** can stay incomplete for each request. The list says so, and Enter sends the
  name that the owner typed.
- **The API process may not reach a Machine that a worker reaches.** The list is then not complete, as the Git
  state is `unavailable` today.
- **Threats.** Paths of another owner: the same Chat check as for the skills, and a test. A path that the
  `read` rules hide: the route leaves it out, also from the count. Another owner's skills: the Chat is loaded in the owner's scope, and an unknown Chat is 404. A
  host path in the browser: the response type has no field for it. Text of a repository in the list: plain
  text, and the name grammar admits no markup.

## Open Questions

None. Safari, Firefox, an IME, and a screen reader need a check by hand, and the tasks say which one was done.

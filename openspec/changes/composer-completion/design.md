# Design

## Context

The composer is one controlled textarea. Enter sends, or steers while a Run is live. Mod+Enter queues. On a
touch keyboard Enter adds a line. The API alone parses commands
([chat-commands](../../specs/chat-commands/spec.md)), and only for a Chat that exists. The API also finds the
mentions, with a grammar that leaves out code, `\$`, and a `$` inside a word.

A Run composes its skills from the operator directories and three directories of the Workspace root. The
Workspace part comes through the Machine daemon in a bounded snapshot. Both parts work without a Run.

| Product         | Trigger                        | Enter on an entry                  |
| --------------- | ------------------------------ | ---------------------------------- |
| [OMP][omp]      | `/`, `/skill:`                 | completes and sends a slash name   |
| [OpenClaw][oc]  | `/`, and `$` outside code      | inserts a skill, can run a command |
| [Codex][codex]  | `/`, `$`                       | inserts a skill, runs a command    |
| [T3 Code][t3]   | `/`, `$`, and no money amounts | inserts, as Tab does               |
| [OpenCode][oco] | `/` at the start, `@`          | inserts or runs                    |

[omp]: https://github.com/can1357/oh-my-pi/blob/cc0344ea0a28453457f40cc813260dd86b13c4a9/packages/coding-agent/src/ui/composer/composer.tsx#L2308
[oc]: https://github.com/openclaw/openclaw/blob/f703d245243e6a4175d93d6fb94cf12e11f04c27/ui/src/components/composer-menu.ts
[codex]: https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/bottom_pane/skill_popup.rs
[t3]: https://github.com/pingdotgg/t3code/blob/e4d54e0b515ce0024cc0768c7252dff50d8a5e35/packages/shared/src/composerTrigger.ts
[oco]: https://github.com/anomalyco/opencode/blob/7daf7e7199f6a716636d9d0b8df023229cc12de8/packages/tui/src/component/prompt/autocomplete.tsx

## Goals / Non-Goals

**Goals:** the owner finds a command or a skill without leaving the keyboard, a send never happens by
accident, and the list never promises what a send would not do.

**Non-Goals:** a rich-text composer, and a registry of completion sources.

## Decisions

### D1. Enter completes a part of a name, and sends a complete one

Enter and Tab insert the highlighted entry. When the text already is the complete name of an entry, nothing is
left to insert, and Enter keeps its normal meaning. `/compact` and Enter thus work as today. OMP and Codex run
a command from the list. A steer that starts by accident is worse in a Chat with a live Run than one more
key press.

On a touch keyboard Enter adds a line, also while the list is open. A tap chooses.

### D2. One parser decides where a mention is

The code of `skill-mention.ts` moves to `@workspace/runtime-safety`, where the web client already takes the
sanitizer from. It gains one function: the mention that the caret is in, also when its name is not complete.
A second parser in the web client would drift, and the list would then open inside a code block.

A command needs no parser. The rule is a `/` at index 0 and a caret inside the name.

### D3. The route reports the skills of one Chat

`GET /api/v1/chats/:id/skills` returns `items` with `name`, `description`, and `origin` (`operator` or
`workspace`), and `workspace` with `none`, `complete`, or `incomplete`.

- It uses the same composition as a Run, so the precedence is the same. An unavailable entry is removed after
  that composition: a broken package of the Workspace also hides the operator package with its name in a Run.
- A manual-only package is in the list, because a mention loads it.
- Host paths and diagnostics stay out. The descriptions of a Workspace come from its files, so the client
  renders them as plain text.
- Before it reads the Machine, it makes the checks of a Run: `read` is offered, the Machine is the one of the
  binding, and `enter_workspace` accepts the root for an owner route. When one of them fails, `workspace` is
  `none`, as the Run would detach.
- The work has a deadline of 10 seconds, the handshake included. A full snapshot of a large Workspace needs
  more than 100 calls. When the deadline, a limit, or an offline Machine stops it, the answer holds what was
  read, and `workspace` is `incomplete`.
- It has the rate limit of the Git state route.

A Run can still reject a listed skill: the permission mode and the `read` rules decide when it loads. The list
is no permission.

**Alternative: extend `GET /api/v1/skills`.** Its contract is an inspection of the operator catalog with
source paths. It has no Chat, and it stays as it is.

**A Chat that does not exist yet** has no Workspace. The client then reads `GET /api/v1/skills`, and the list
says that the skills of the Workspace show after the first message.

### D4. The commands are a constant of the web client

There are two. The client takes the names from the generated type of the command result, so a new command fails the type check until it has an entry. A route for
two constants would be a registry before its second source. #1489 can add one.

The list holds commands only when a send would run them: the Chat exists, it is not archived, and the draft has
no attachment.

### D5. A listbox of our own, in a popover without focus

`Autocomplete` of Base UI can take a textarea, but it needs a guard on each key while it is closed. Escape
otherwise clears the whole draft
([mui/base-ui#4245](https://github.com/mui/base-ui/issues/4245)). It hides the Send button from assistive
technology while it is open ([#6071](https://github.com/mui/base-ui/issues/6071)), and it sets a role that HTML
does not allow on a textarea. `cmdk` takes the arrow keys at all times.

The list is a `listbox` in the popover of the design system, which places it above the message field and
outside the card that cuts its overflow. The focus stays in the textarea. `aria-controls` and
`aria-activedescendant` name the list and the highlighted entry. The textarea keeps its role. A live region
says how many entries there are.

### D6. An insertion is one step of the undo history

The client inserts with `document.execCommand('insertText')`, which fires the normal `onChange`. Setting the
value of the field made Ctrl+Z do nothing in the probe. The method is deprecated and has no replacement. When
it returns `false`, the client sets the value.

### D7. Order and highlight

An entry matches by its complete name, the start of its name, the start of a part after a hyphen, and then by a
word of its description. The order of the list is that order, then the name. The first entry is highlighted,
and each change of the text highlights the first one again. The list scrolls and holds each match.

### D8. Escape closes the list for that word

The list stays closed until the caret leaves the word or the trigger is typed again. A late answer of the route
does not open it. The handler marks the event as handled, so the shortcuts of the page do not act on it.

## Risks / Trade-offs

- **A Workspace on a slow Machine** can stay `incomplete` for each request. The list says so, and typing the
  whole name works.
- **The API process may not reach a Machine that a worker reaches.** The list is then `incomplete`, as the Git
  state is `unavailable` today.
- **Threats.** Another owner's skills: the Chat is loaded in the owner's scope, and an unknown Chat is 404. A
  host path in the browser: the response type has no field for it. Text of a repository in the list: plain
  text, and the name grammar admits no markup.

## Open Questions

None. Safari, Firefox, an IME, and a screen reader need a check by hand, and the tasks say which one was done.

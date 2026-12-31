# Tasks

## Delivery order

`master <- composer-completion/proposal <- composer-completion/skills <- composer-completion/composer <- composer-completion/commands <- composer-completion/paths <- composer-completion/finalize`

The layers are stacked. The composer reads the route and the parser of the layer below it.

| Layer      | Contents                                                   | Estimate    |
| ---------- | ---------------------------------------------------------- | ----------- |
| `proposal` | This change                                                | 500 lines   |
| `skills`   | The shared parser, the route, the clients                  | 900 lines   |
| `composer` | The list, the keys, the commands and the skills, the pages | 1,800 lines |
| `commands` | The command route, and no names in the client              | 400 lines   |
| `paths`    | The path route, the marker parser, the list after `@`      | 1,500 lines |
| `finalize` | Spec sync and archive                                      | moves only  |

The scenarios of `composer-completion` are the acceptance of #1671 and #1672, and the `composer` layer closes both.

## 1. `composer-completion/skills`

- [x] 1.1 Move the mention parser to `@workspace/runtime-safety` with its tests, and add the mention at the caret (D2). Verify that the API tests of the mentions pass without a change of their cases. Add a property test: with the caret at the end of a mention that the parser finds, the new function gives its name.
- [x] 1.2 Add the route with its checks, deadline, and rate limit (D3). Report each source that was not read completely. Verify each scenario of the `agent-skills` delta over HTTP, with another owner and an offline Machine. Regenerate the clients, and verify a clean second generation.
- [x] 1.3 Update the operator page of the skills and the threat model, and add the changeset. Verify `pnpm lint:markdown`.

## 2. `composer-completion/composer`

- [x] 2.1 Add the list and its keys (D1, D5, D7, D8) with the commands (D4). Verify each scenario of the command, key, Escape, order, and screen reader requirements with stories that press real keys.
- [x] 2.2 Add the skills (D3), also for a new Chat. Verify each scenario of the skill and plain-text requirements with stories.
- [x] 2.3 Insert in one step of the undo history (D6). Verify the undo in a browser, because jsdom has no `execCommand`.
- [ ] 2.4 Verify with a browser test that the owner completes a command and a skill, and that the send carries the text of the draft. Record which checks by hand were made: Safari, Firefox, an IME, a phone, a screen reader.
  - `e2e/web/chat/composer-completion.spec.ts` is written and not run yet.
  - Made in Chromium with keys of the browser: a choice, Ctrl+Z, a redo, Escape, Shift+Tab, and a click on an entry.
  - Not made: Safari, Firefox, an IME, a phone, and a screen reader. The stories only simulate a composition and a tap.
- [x] 2.5 Add the reference page and the web part of the changeset. Verify `pnpm lint:markdown`.

## 3. `composer-completion/commands`

- [x] 3.1 Move the commands to one table of the API, let the parser and the new route read it, and regenerate the clients (D4). Verify each scenario of "The API lists the commands that it recognizes".
- [x] 3.2 Read the list in the composer, delete the constant, and show the result of an unknown command. Verify with a story whose list holds a command that the client does not know. Update the changeset and the reference page.

## 4. `composer-completion/paths`

- [ ] 4.1 Move the marker parser to `@workspace/runtime-safety` with its tests, and add the marker at the caret. Verify that the API tests of the imports pass without a change of their cases, with the property test of 1.1 for markers.
- [ ] 4.2 Add the path route with its fuzzy match, checks, bounds, and rate limit (D9). Verify each scenario of "An owner can search the paths of the Workspace of a Chat" over HTTP, with another owner and an offline Machine.
- [ ] 4.3 Add the list after `@`. Verify each scenario of "An at sign offers the paths of the Workspace" with stories, and with a browser test that a chosen file is imported by the send.
- [ ] 4.4 Update the reference pages, the threat model, and the changeset. Verify `pnpm lint:markdown`.

## 5. `composer-completion/finalize`

- [ ] 5.1 Sync the deltas, archive the change, and verify `pnpm exec openspec validate --all --strict`. This needs approval of the proposal first.

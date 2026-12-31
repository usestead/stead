# Tasks

## Delivery order

`master <- composer-completion/proposal <- composer-completion/skills <- composer-completion/composer <- composer-completion/finalize`

The layers are stacked. The composer reads the route and the parser of the layer below it.

| Layer      | Contents                                                   | Estimate    |
| ---------- | ---------------------------------------------------------- | ----------- |
| `proposal` | This change                                                | 500 lines   |
| `skills`   | The shared parser, the route, the clients                  | 900 lines   |
| `composer` | The list, the keys, the commands and the skills, the pages | 1,800 lines |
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

## 3. `composer-completion/finalize`

- [ ] 3.1 Sync the deltas, archive the change, and verify `pnpm exec openspec validate --all --strict`. This needs approval of the proposal first.

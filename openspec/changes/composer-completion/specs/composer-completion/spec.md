# composer-completion delta

## Purpose

Completion in the message composer of the web client: the commands of a Chat after `/`, and its skills
after `$`.

## ADDED Requirements

### Requirement: A slash at the start offers the commands of the Chat

The list MUST open when the text starts with `/` and the caret is in the name after it. It MUST hold each
command that the API recognizes, with its argument and a description. It MUST NOT open when a send would not run
a command: the Chat does not exist, it is archived, or the draft has an attachment.

#### Scenario: Find a command

- **WHEN** the owner types `/` in a Chat
- **THEN** the list shows `/rename [title]` and `/compact [focus]`

#### Scenario: A new Chat

- **WHEN** the owner types `/` before the first message
- **THEN** no list opens

#### Scenario: A path

- **WHEN** the owner types `/etc/hosts`
- **THEN** no list is open, and Enter sends the text

#### Scenario: A slash before text that exists

- **WHEN** the draft is `the release`, and the owner types `/` at its start
- **THEN** the list opens

### Requirement: A dollar sign offers the skills of the Chat

The list MUST open when the caret is in a `$` token that a send would read as the start of a mention. The rules
for code, `\$`, and word boundaries MUST be those of the API. It MUST hold the skills that the Chat can load. In a
new Chat it MUST hold the operator skills, and it MUST say that those of the Workspace show after the first message.

#### Scenario: A skill in a sentence

- **WHEN** the owner types `Compare these with $re`
- **THEN** the list shows the skills that match `re`

#### Scenario: An amount of money

- **WHEN** the owner types `it costs $5`
- **THEN** no list is open

#### Scenario: Code

- **WHEN** the caret is in a fenced block or an inline code span, and the owner types `$`
- **THEN** no list opens

#### Scenario: The Workspace is not complete

- **WHEN** the Machine of the Workspace is offline
- **THEN** the list shows the operator skills, and says that some skills of the Workspace could not be read

### Requirement: A choice changes only the draft

A choice MUST replace the token with the name and one space, and put the caret after it. It MUST keep the text before
and after the token. It MUST NOT send, steer, or queue. One undo MUST restore the text from before the choice.

#### Scenario: A choice in the middle of a text

- **WHEN** the draft is `use $te for this`, the caret is after `te`, and the owner chooses `technical-writing`
- **THEN** the draft is `use $technical-writing for this`, and nothing is sent

#### Scenario: Undo

- **WHEN** the owner chooses an entry and then presses the undo shortcut
- **THEN** the draft is the text from before the choice

### Requirement: The keys of the list do not take the keys of the composer

While the list has an entry, the arrow keys up and down MUST move the highlight, and Tab and Enter MUST choose.
Enter MUST keep its normal meaning when the token is the complete name of an entry, on a touch keyboard, and with a
modifier. Each other key MUST reach the textarea. While the list is closed or empty, each key MUST reach it.
A key press of an active IME composition MUST do nothing in the list.

#### Scenario: Enter on a part of a name

- **WHEN** the owner types `/ren` and presses Enter
- **THEN** the draft is `/rename` with a space, and nothing is sent

#### Scenario: Enter on a complete name

- **WHEN** the owner types `/compact` and presses Enter
- **THEN** the command is sent

#### Scenario: Nothing matches

- **WHEN** the owner types `$zzz` and presses Enter
- **THEN** the message is sent

#### Scenario: Queue with the list open

- **WHEN** a Run is live, the list is open, and the owner presses Mod+Enter
- **THEN** the message is queued as it is

#### Scenario: A phone

- **WHEN** the owner taps an entry on a phone
- **THEN** the entry is inserted, and the keyboard stays open

### Requirement: Escape closes the list and nothing else

Escape MUST close an open list and keep the draft. The list MUST stay closed for that token, also when skills
arrive later. No shortcut of the page MUST act on that key press.

#### Scenario: A late answer

- **WHEN** the owner types `$`, presses Escape, and the skills then arrive
- **THEN** the list stays closed

#### Scenario: Escape in an expanded composer

- **WHEN** the composer is expanded, the list is open, and the owner presses Escape
- **THEN** the list closes, and the composer stays expanded

### Requirement: The list orders by the match

An entry MUST match by its complete name, the start of its name, the start of a part after a hyphen, or a word of
its description, in that order. The first entry MUST be highlighted after each change of the token. The list
MUST hold each match, and the arrow keys MUST follow the order on the screen.

#### Scenario: The name before the description

- **WHEN** `pdf` and `report` are skills, the description of `report` holds the word `pdf`, and the owner types
  `$pdf`
- **THEN** `pdf` is first and highlighted, and `report` follows

#### Scenario: The highlight after a change

- **WHEN** the owner moves to the third entry and then types one more letter
- **THEN** the first entry of the new list is highlighted

### Requirement: The list works with a screen reader

The focus MUST stay in the message field. The field MUST name the list and the highlighted entry, and it MUST keep its
role. A live region MUST tell the number of entries. The Send button MUST stay reachable while the list is
open.

#### Scenario: The highlighted entry has a name

- **WHEN** the owner moves the highlight to `/compact`
- **THEN** the field names that entry as the active one

### Requirement: Text of a skill is plain text

The client MUST render the name and the description of a skill as plain text.

#### Scenario: Markup in a description

- **WHEN** a skill of the Workspace has the description `<b>Deploy</b> [now](https://example.com)`
- **THEN** the list shows these characters, and no link

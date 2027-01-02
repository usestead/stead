# composer-completion delta

## Purpose

Completion in the message field of the web client: the commands of a Chat after `/`, its skills
after `$`, and the files of its Workspace after `@`.

## ADDED Requirements

### Requirement: The token ends at the caret

A token MUST be the text from its trigger to the caret. A list MUST be open only for a caret, not for a selected
range. Only a change of the text MUST open a list. The text after the caret MUST NOT change what the list holds.

#### Scenario: A slash before text that exists

- **WHEN** the draft is `the release`, the owner types `/` at its start, and chooses `/rename`
- **THEN** the draft is `/rename the release`

#### Scenario: A click into a name

- **WHEN** the draft holds `$review`, and the owner clicks into that word
- **THEN** no list opens

#### Scenario: A selected range

- **WHEN** the owner selects a part of `$review`
- **THEN** no list is open

### Requirement: A slash at the start offers the commands of the Chat

The list MUST open when the text starts with `/` and the token is the start of a command name. It MUST hold each
command of the command list of the API, with its argument and a description. The web client MUST NOT hold a list
of command names. It MUST NOT open when a send would not run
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

#### Scenario: The argument

- **WHEN** the owner types `/rename Rel`
- **THEN** no list is open

#### Scenario: A command that this client version does not know

- **WHEN** the API lists a command `deploy` that was added after the release of the web client
- **THEN** the list shows `/deploy`, and a choice inserts it

### Requirement: An at sign offers the paths of the Workspace

The list MUST open when the caret is after an `@` that the API reads as the start of an import marker, and the
Chat has a bound Workspace. It MUST show whether an entry is a file or a directory. A choice of a file MUST insert
a marker that the API reads as that file. A choice of a directory MUST keep the list open on its contents.

#### Scenario: A part of a file name

- **WHEN** the owner types `Look at @chat-tr` in a Chat with a Workspace
- **THEN** the list shows the paths whose names hold `chat-tr`, and a choice inserts `@` with the complete path

#### Scenario: Through the directories

- **WHEN** the owner types `@`, chooses the directory `docs`, and then the file `index.md`
- **THEN** the draft holds `@docs/index.md`

#### Scenario: A path with a space

- **WHEN** the owner chooses the file `my notes/a b.md`
- **THEN** the draft holds `@"my notes/a b.md"`

#### Scenario: An email address

- **WHEN** the owner types `leo@example`
- **THEN** no list opens

#### Scenario: No Workspace

- **WHEN** the Chat has no bound Workspace and the owner types `@`
- **THEN** no list opens

#### Scenario: The Machine does not answer

- **WHEN** the Machine of the Workspace is offline and the owner types `@src`
- **THEN** the list says that the files could not be read, and Enter sends the text

### Requirement: An owner can search the paths of the Workspace of a Chat

`GET /api/v1/chats/:id/paths` MUST return at most 50 paths of the primary Workspace root that match the query,
relative to that root. It MUST ignore the letter case. It MUST leave out what the walk policy skips and what the
`read` rules reject. It MUST say when the result is not complete.

#### Scenario: Letters of a name in order

- **WHEN** the query is `chattr` and the Workspace holds `docs/chat-transcript.md`
- **THEN** the result holds `docs/chat-transcript.md`

#### Scenario: The letter case

- **WHEN** the query is `readme` and the root holds `README.md`
- **THEN** the result holds `README.md`

#### Scenario: A rejected path

- **WHEN** the `read` rules reject `.env`, and the query is `env`
- **THEN** the result does not hold `.env` and does not say that something was left out

#### Scenario: A file that was just made

- **WHEN** a file is made in the Workspace after a search
- **THEN** a search at most 30 seconds later finds it

#### Scenario: Too many paths

- **WHEN** more than 50 paths match
- **THEN** the result holds 50 and says that it is not complete

#### Scenario: Another owner

- **WHEN** user B sends the request for a Chat of user A
- **THEN** the API answers 404

### Requirement: The API lists the commands that it recognizes

`GET /api/v1/commands` MUST return each command that a send can run, with its name, argument, description, and
origin. The parser of the message route MUST recognize exactly these names.

#### Scenario: The commands of today

- **WHEN** the owner requests the list
- **THEN** it holds `rename` and `compact` with the origin `built-in`

#### Scenario: One table

- **WHEN** a command is added to the table of the API
- **THEN** the list holds it, and a send that starts with its name runs it

### Requirement: A dollar sign offers the skills of the Chat

The list MUST open when the caret is after a `$` that the API reads as the start of a mention. The rules for
code, `\$`, and the character before the `$` MUST be those of the API. It MUST NOT open in a text that a send runs as
a command. It MUST hold the skills of the mention
list, each with its description. It MUST mark a skill of the Workspace.

#### Scenario: A skill in a sentence

- **WHEN** the owner types `Compare these with $re`
- **THEN** the list shows the skills whose names match `re`

#### Scenario: An amount of money

- **WHEN** the owner types `it costs $5`
- **THEN** no list is open

#### Scenario: Code

- **WHEN** the caret is in a fenced block or in a closed inline code span, and the owner types `$`
- **THEN** no list opens

### Requirement: The list says when skills are missing

The list MUST say that it loads the skills, that they could not be loaded, or that the mention list is not
complete. For a new Chat with a chosen working directory it MUST say that the skills of the Workspace show after
the first message. Such a notice MUST NOT be an entry.

#### Scenario: The Machine is offline

- **WHEN** the mention list of a Chat is not complete
- **THEN** the list shows the skills that it has, and says that some skills could not be read

#### Scenario: The request fails

- **WHEN** the request for the skills gives an error or a rate limit
- **THEN** the list says that the skills could not be loaded, and Enter sends the message

#### Scenario: No skills

- **WHEN** the mention list is complete and empty, and there is no notice
- **THEN** no list opens

### Requirement: The skills are at most a minute old

The client MUST read the mention list at the first `$` of a page, not when the page loads. A list MUST read it
again when the last answer is older than one minute, or when the Workspace of the Chat changed. Entries of the
earlier Workspace MUST NOT show. An error MUST NOT count as an answer. The client MUST send `chatId` only after the
API stored the Chat.

#### Scenario: After an error

- **WHEN** the request failed, and the owner types the next `$`
- **THEN** the client reads the mention list again

#### Scenario: Another Workspace

- **WHEN** the Chat enters another Workspace, and the owner then types `$`
- **THEN** the list shows the skills of the new Workspace

### Requirement: A choice changes only the draft

A choice MUST replace the token with the name, and put the caret after one space. It MUST add that space only when
none follows. It MUST keep the text before and after the token. It MUST NOT send, steer, or queue. One undo MUST
restore the text from before the choice in a browser that supports the insertion of text as an edit.

#### Scenario: A choice in the middle of a text

- **WHEN** the draft is `use $te for this`, the caret is after `te`, and the owner chooses `technical-writing`
- **THEN** the draft is `use $technical-writing for this` with one space after the name, and nothing is sent

#### Scenario: Undo

- **WHEN** the owner chooses an entry and then presses the undo shortcut
- **THEN** the draft is the text from before the choice

### Requirement: The keys of the list do not take the keys of the composer

While the list has an entry, the arrow keys up and down MUST move the highlight, and Tab and Enter MUST choose the
highlighted entry. A key with a modifier, a key of an active IME composition, and each other key MUST reach the
message field. A list with no entry and no notice MUST be closed. While the
list is closed, each key MUST reach the message field. With only a notice, each key except Escape MUST reach it.

#### Scenario: Enter on a part of a name

- **WHEN** the owner types `/ren` and presses Enter
- **THEN** the draft is `/rename` with a space, and nothing is sent

#### Scenario: Nothing matches

- **WHEN** the owner types `$zzz` and presses Enter
- **THEN** the message is sent

#### Scenario: Queue with the list open

- **WHEN** a Run is live, the list is open, and the owner presses Mod+Enter
- **THEN** the message is queued as it is

#### Scenario: Back with Shift+Tab

- **WHEN** the list is open and the owner presses Shift+Tab
- **THEN** the focus moves back, and the draft does not change

### Requirement: Enter sends when there is nothing to complete

Enter MUST keep its normal meaning when the highlighted entry is the complete token, and on a touch keyboard. For a `$` token it MUST also keep it while the list shows a notice of missing skills and the owner did not move
the highlight.

#### Scenario: Enter on a complete name

- **WHEN** the owner types `/compact` and presses Enter
- **THEN** the command is sent

#### Scenario: A longer name is highlighted

- **WHEN** the owner types `$review`, moves the highlight to `review-pr`, and presses Enter
- **THEN** the draft holds `$review-pr`, and nothing is sent

#### Scenario: A name that the list does not know

- **WHEN** the mention list is not complete, it holds `deploy-prod`, and the owner types `$deploy` and presses Enter
- **THEN** the message is sent with `$deploy`

#### Scenario: A new Chat in a working directory

- **WHEN** a new Chat has a chosen working directory, the operator has the skill `deploy-prod`, and the owner
  types `$deploy` and presses Enter
- **THEN** the message is sent with `$deploy`

#### Scenario: A phone

- **WHEN** the owner taps an entry on a phone
- **THEN** the entry is inserted, and the keyboard stays open

### Requirement: Escape closes the list and nothing else

Escape MUST close an open list, also one without an entry, and keep the draft. The list MUST stay closed for that
trigger, also when skills arrive later. No shortcut of the page MUST act on that key press.

#### Scenario: A late answer

- **WHEN** the owner types `$`, presses Escape, and the skills then arrive
- **THEN** the list stays closed

#### Scenario: A live Run

- **WHEN** a Run is live, the list is open, and the owner presses Escape
- **THEN** the list closes, and the Run continues

### Requirement: The list orders by the match

An entry MUST match by its complete name, the start of its name, or the start of a part after a hyphen, in that
order. The first entry MUST be highlighted after each change of the token. The list MUST hold each match, and
the arrow keys MUST follow the order on the screen.

#### Scenario: The start of the name first

- **WHEN** `report-pdf` and `pdf-forms` are skills, and the owner types `$pdf`
- **THEN** `pdf-forms` is first and highlighted, and `report-pdf` follows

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

## Purpose

An owner can send messages to Stead from their own Telegram account and get the results there. This
capability owns the bot connection, the link between a Telegram account and an owner, the messages in
both directions, and the settings of the owner.

## ADDED Requirements

### Requirement: The operator configures one bot

`channels.telegram.token` MUST turn the channel on. Without it, Stead MUST send no request to Telegram,
and each owner route of the channel MUST report the channel as not available. `channels.telegram.apiOrigin`
can name another Bot API server. The default MUST be `https://api.telegram.org`.

#### Scenario: No token

- **WHEN** the configuration has no `channels.telegram` entry
- **THEN** no request goes to Telegram, and the owner sees no Telegram section in Settings

### Requirement: The token is never shown

Stead MUST NOT put the bot token in a log, an error, an owner response, or model context. This rule MUST
also hold for a failed request, whose URL contains the token.

#### Scenario: A request fails

- **WHEN** Telegram refuses a connection
- **THEN** the log names the method and the kind of failure, and it holds no part of the token

### Requirement: One process reads the updates of a bot

Stead MUST read updates with `getUpdates`. At most one request for updates MUST be open per bot, for all
processes of the installation. After a worker stops, another worker MUST continue within two minutes.

#### Scenario: Two workers

- **WHEN** two workers run with the same configuration
- **THEN** each update is handled one time

### Requirement: An update has its effect one time

Stead MUST confirm an update only after its effect is stored. When an update arrives again, Stead MUST
store no second message and start no second Run.

#### Scenario: A worker stops after the send

- **WHEN** a worker stores the message of an update and stops before it confirms the update
- **THEN** the Chat has one message and one Run for that update

#### Scenario: An update that Stead refuses

- **WHEN** a message cannot start a Run because no model is configured
- **THEN** the bot says so, and the next update is handled

### Requirement: The owner links their Telegram account

An owner MUST start the link in Stead. Stead MUST give the owner a `t.me` link with a random code. The
code MUST expire after 10 minutes, MUST work one time, and MUST be stored as a hash. A new code MUST
replace the last one.

#### Scenario: The owner opens the link

- **WHEN** the owner presses Start in Telegram with a code that is valid
- **THEN** the Telegram account is linked to that owner, and the bot confirms it

#### Scenario: An old code

- **WHEN** a Telegram account sends `/start` with a used or expired code
- **THEN** nothing is linked, and the bot says to get a new link in Stead

### Requirement: One Telegram account has one owner

A Telegram account MUST be linked to at most one owner, and an owner MUST have at most one Telegram
account. A new link of an owner MUST replace the last one. Stead MUST refuse an account that another
owner has linked.

#### Scenario: The account of another owner

- **WHEN** user B opens a link with a Telegram account that is linked to user A
- **THEN** the account stays linked to user A, and user B has no link

### Requirement: An account without a link starts nothing

A message from a Telegram account without a link MUST store nothing and start nothing. The bot MUST
answer only `/start` from such an account, with a fixed text. Stead MUST ignore each update that does not
come from a private chat.

#### Scenario: A stranger writes

- **WHEN** an account without a link sends `delete my files`
- **THEN** no Chat, message, or Run is created, and the bot sends no answer

#### Scenario: A group

- **WHEN** the bot is in a group, and a linked owner writes there
- **THEN** Stead ignores the message

### Requirement: A text message is an owner send

A text message from a linked account MUST be an owner send in the current Chat of the link. With a live
Run, it MUST be a steer. Without a current Chat, or when that Chat is archived, the message MUST start a
new Chat, which becomes the current one.

#### Scenario: The first message

- **WHEN** a linked owner sends `What changed today?` and has no current Chat
- **THEN** a new Chat holds that message, and a Run starts

#### Scenario: A message during a Run

- **WHEN** a linked owner sends a message while a Run of the current Chat is live
- **THEN** the message reaches that Run at its next step boundary

#### Scenario: The owner asks for a new Chat

- **WHEN** a linked owner sends `/new` and then `Hello`
- **THEN** `Hello` starts a new Chat

### Requirement: A message that is not text gets an answer

For a message without text from a linked account, the bot MUST say that it reads text only. Stead MUST
store nothing for it.

#### Scenario: A photo

- **WHEN** a linked owner sends a photo
- **THEN** the bot says that it reads text only, and no Run starts

### Requirement: A send from Telegram never has the mode bypass

The permission mode of a send from Telegram MUST be `default`. When the operator does not enable it, the
mode MUST be `read-only`. When the operator enables neither, no Run MUST start, and the bot MUST say so.

#### Scenario: The operator enables each mode

- **WHEN** the operator enables `default`, `read-only`, and `bypass`, and a linked owner sends a message
- **THEN** the Run has the mode `default`

### Requirement: The final reply returns to Telegram

When a turn Run of the current Chat ends `completed`, the bot MUST send the visible text of its final
reply. This rule MUST hold only while the newest owner message of that Chat came from Telegram. It MUST
also hold for a Run that a background job, a monitor, or a Chat-to-Chat message started.

#### Scenario: A reply

- **WHEN** the Run of a Telegram message ends `completed`
- **THEN** the owner gets the final reply in Telegram

#### Scenario: A background job ends later

- **WHEN** that Run started a background job, and the job notice starts another Run an hour later
- **THEN** the owner gets the final reply of that Run too

#### Scenario: The owner moved to the web client

- **WHEN** the owner sends the next message in the web client
- **THEN** the bot sends no reply of its Run

### Requirement: A failed Run sends a notice

When such a Run ends `failed` or `expired`, the bot MUST send one fixed sentence. The sentence MUST NOT
hold the error. For a `cancelled` Run and for a compaction Run, the bot MUST send nothing.

#### Scenario: The provider fails

- **WHEN** the Run of a Telegram message ends `failed`
- **THEN** the owner gets one sentence that says so and points to Stead

### Requirement: A long reply is divided

A reply above 4,096 characters MUST arrive as several messages in order. The bot MUST send at most five,
and the last one MUST say that the rest is in Stead. When Telegram limits the rate, the bot MUST wait for
the time that Telegram names.

#### Scenario: A reply of 6,000 characters

- **WHEN** the final reply has 6,000 characters
- **THEN** two messages hold the complete text in order

### Requirement: The owner sees and removes the link

Settings MUST show whether a Telegram account is linked, with its name. It MUST say that Telegram can
read the messages. When the owner removes the link, the next message from that account MUST start nothing,
and the bot MUST send no more replies.

#### Scenario: The owner removes the link

- **WHEN** the owner removes the link while a Run of a Telegram message is live
- **THEN** the Run continues, and its final reply does not go to Telegram

#### Scenario: Another owner

- **WHEN** user B reads or removes the Telegram link of user A
- **THEN** user B sees no link, and the link of user A stays

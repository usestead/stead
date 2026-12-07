## ADDED Requirements

### Requirement: A date member names a window of dates on a Chat locator

A `D` member MUST name a window of whole dates in the instance timezone. Its forms are `D<date>..<date>`, `D<date>..`, `D..<date>`, `D<date>`, `D<year>-<month>`, and `D<year>`, with ISO 8601 dates. Both named dates belong to the window. A month or a year names all its dates. Only `chat://` and `chat://<chatId>` accept a `D` member.

#### Scenario: A month names its dates

- **WHEN** the model reads `chat://:D2026-09`
- **THEN** the window starts at 2026-09-01 00:00 and ends before 2026-10-01 00:00, instance time

#### Scenario: An open end names no bound

- **WHEN** the model reads `chat://:D2026-09-01..`
- **THEN** the window has no end bound

#### Scenario: A message locator refuses a date

- **WHEN** the model reads `chat://<chatId>/7:D2026-09`
- **THEN** the read fails with `invalid_selector`

### Requirement: An invalid date window fails before any read

A `D` member MUST fail with `invalid_selector` when a date is invalid or when its start is after its end. A month above 12 and a day that the month does not have are invalid dates. The failure MUST occur before any Chat lookup. The message MUST name the accepted forms.

#### Scenario: A thirteenth month fails

- **WHEN** the model reads `chat://:D2026-13`
- **THEN** the read fails with `invalid_selector` and reads no Chat

#### Scenario: A reversed window fails

- **WHEN** the model reads `chat://:D2026-10-01..2026-09-01`
- **THEN** the read fails with `invalid_selector`

### Requirement: A date listing names the Chats active in its window

`read("chat://:D…")` MUST list each owned Chat that has an eligible message with a timestamp in the window. A row MUST carry the shared Chat row, the first and last in-range message locators, and the count of in-range eligible messages. Rows MUST follow the last in-range activity, newest first, then the Chat identifier. Creation or title-change times MUST NOT qualify a Chat.

#### Scenario: Recap of a day yields pointers, then reads

- **WHEN** the model reads the date listing of one day in which the owner had eligible activity in three Chats
- **THEN** the result contains three rows with titles, in-range counts, and first and last in-range locators
- **AND** read accepts each first locator directly

#### Scenario: Activity is qualified by eligible messages only

- **WHEN** a Chat inside the window contains only system, tool, or retryable assistant rows
- **THEN** it is not listed and contributes no count

#### Scenario: Chat metadata time does not qualify activity

- **WHEN** a Chat was created or renamed inside the window but every eligible message falls outside it
- **THEN** it is not listed

### Requirement: A date listing pages by row

A date listing MUST return at most 20 rows by default. Bare members after the `D` member MUST select rows of the listing, such as `chat://:D2026-09,21-40`. When more rows exist, the result MUST end with a readable continuation locator for the next rows. Archived Chats MUST be listed, because chat search covers them.

#### Scenario: A long month continues

- **WHEN** 45 Chats were active in September 2026
- **THEN** `read("chat://:D2026-09")` lists 20 rows and ends with the locator `chat://:D2026-09,21-40`

#### Scenario: An archived Chat is listed

- **WHEN** an archived Chat had eligible activity in the window
- **THEN** the date listing includes it

### Requirement: A date window on one Chat reads its in-range messages

`read("chat://<chatId>:D…")` MUST read the eligible messages of that Chat with a timestamp in the window, in sequence order, with the rows of the Chat index. It MUST skip an out-of-range message between two in-range messages. It MUST keep the bounds of the Chat index. Its continuation MUST keep the `D` member and add an `M` member, such as `chat://<chatId>:D2026-09,M120-200`.

#### Scenario: Sequence order does not prove period membership

- **WHEN** an out-of-range message lies between two in-range messages of one Chat
- **THEN** the date read of that Chat omits it

### Requirement: A date read keeps owner isolation

A date listing or a date read MUST use only the trusted Run owner identity, and its statements MUST verify that identity. It MUST refuse empty identity, also when a real owner id comes with it. It MUST NOT name, count, or reveal a Chat of another owner.

#### Scenario: Another owner's activity is invisible

- **WHEN** another owner had activity in the window
- **THEN** the date listing omits each of that owner's Chats and counts none of their messages

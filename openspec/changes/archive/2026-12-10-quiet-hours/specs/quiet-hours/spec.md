# quiet-hours

## Purpose

An Owner can set one quiet-hours window on the account. When the Owner opens Stead inside the window, a full-page notice offers a pause. The notice is light friction and not a lock.

## ADDED Requirements

### Requirement: An Owner stores one quiet-hours window

The system MUST store at most one quiet-hours window for each Owner. The window has a start and an end, in minutes since midnight. It applies on every device. No stored window means quiet hours are off.

#### Scenario: Owner sets a window

- **WHEN** an Owner sets a start and an end
- **THEN** the window is stored for that Owner
- **AND** a read from any device returns the same window

#### Scenario: Owner has no window

- **WHEN** an Owner who never set a window reads it
- **THEN** the response reports no window
- **AND** the request does not fail

#### Scenario: Owner replaces the window

- **WHEN** an Owner sets a new window
- **THEN** the new window replaces the old window
- **AND** the Owner still has one window

#### Scenario: Owner clears the window

- **WHEN** an Owner clears the window
- **THEN** the window is deleted
- **AND** quiet hours are off
- **AND** a second clear succeeds

### Requirement: The window has a bounded shape

Each bound MUST be a whole number from 0 to 1439 and a multiple of 15. The window can cross midnight. The system MUST reject a start that equals the end.

#### Scenario: Window crosses midnight

- **WHEN** an Owner sets a start of 1380 and an end of 420
- **THEN** the window is stored
- **AND** it runs from 23:00 to 07:00 on the next day

#### Scenario: Start equals end

- **WHEN** an update has the same start and end
- **THEN** the update is rejected with a validation error
- **AND** the stored window is unchanged

#### Scenario: Bound is off the grid

- **WHEN** an update has a bound that is not a multiple of 15, or outside 0 to 1439
- **THEN** the update is rejected with a validation error
- **AND** the stored window is unchanged

### Requirement: The window is private to its Owner at the datastore

The window MUST live in a tenant-owned table with row-level security enabled and forced. Owner policies MUST compare the row to the current user. The table MUST NOT have a public-read policy.

#### Scenario: Another user reads the window

- **WHEN** an integration test queries the table as the owning role with another user identity
- **THEN** no row of another Owner is readable
- **AND** no bound is disclosed

#### Scenario: Public identity reads the window

- **WHEN** an unauthenticated caller views a public share of the Owner's Chat
- **THEN** the Owner's window is not readable
- **AND** the shared view shows no quiet-hours data

#### Scenario: Cross-tenant write

- **WHEN** a user tries to set or clear the window of another user
- **THEN** the operation is denied
- **AND** the other user's window is unchanged

#### Scenario: No identity

- **WHEN** a request to read, set, or clear the window has no signed-in session
- **THEN** the request is rejected as unauthenticated
- **AND** no data changes

### Requirement: Quiet hours never reach model context

The system MUST NOT put the window, or the fact that quiet hours are on, in a system prompt, a context item, a tool result, or a prompt receipt.

#### Scenario: Run for an Owner with a window

- **WHEN** a Run starts for an Owner who has a window
- **THEN** the model input contains no bound of the window
- **AND** the prompt receipt contains no bound of the window

### Requirement: The notice shows on load, on return, and on navigation inside the window

When a signed-in page loads, becomes visible again after it was hidden, or is reached by in-app navigation, and the device clock is inside the window, the web client MUST show a full-page quiet-hours notice, unless the Owner chose "Open Stead anyway" since the page last became visible. The notice covers every signed-in page, including a Chat deep link, except the Wellbeing settings page. It MUST NOT cover a public share.

#### Scenario: Load inside the window

- **WHEN** an Owner loads a signed-in page at 23:30 with a window of 23:00 to 07:00
- **THEN** the notice covers the page
- **AND** no stored time zone is used

#### Scenario: Load after midnight in a crossing window

- **WHEN** an Owner loads a signed-in page at 02:00 with a window of 23:00 to 07:00
- **THEN** the notice covers the page

#### Scenario: Window begins while the page is hidden

- **WHEN** an Owner hides the page at 22:50 and returns at 23:10 with a window of 23:00 to 07:00
- **THEN** the notice covers the page

#### Scenario: Window begins before an in-app navigation

- **WHEN** an Owner keeps a page visible at 22:50 and navigates in the app to a Chat at 23:10 with a window of 23:00 to 07:00
- **THEN** the notice covers the Chat page

#### Scenario: Navigation after Open anyway

- **WHEN** an Owner chose "Open Stead anyway" and navigates in the app to another signed-in page while the page stays visible
- **THEN** no notice shows

#### Scenario: Chat deep link

- **WHEN** an Owner opens a link to a Chat inside the window
- **THEN** the notice covers the Chat page

#### Scenario: Load the Wellbeing page inside the window

- **WHEN** an Owner loads the Wellbeing settings page at 23:30 with a window of 23:00 to 07:00
- **THEN** the notice does not cover the page

#### Scenario: Load outside the window

- **WHEN** an Owner loads a signed-in page at 12:00 with a window of 23:00 to 07:00
- **THEN** no notice shows

#### Scenario: End bound is exclusive

- **WHEN** the device clock reads exactly the end of the window
- **THEN** no notice shows

#### Scenario: No window or failed read

- **WHEN** the Owner has no window, or the read of the window fails
- **THEN** no notice shows
- **AND** the Owner can use every page

#### Scenario: Public share

- **WHEN** a visitor opens a public share inside any window
- **THEN** no notice shows

### Requirement: The notice offers two actions and locks nothing

The notice MUST show a heading and a subline. It MUST offer "Open Stead anyway" and "Adjust quiet hours". The notice MUST NOT disable a tool, stop a Run, or change stored data.

#### Scenario: Open anyway

- **WHEN** an Owner chooses "Open Stead anyway"
- **THEN** the notice closes
- **AND** the Owner can use the page they opened

#### Scenario: Adjust quiet hours

- **WHEN** an Owner chooses "Adjust quiet hours"
- **THEN** the Wellbeing settings page opens without the notice

#### Scenario: Run in progress

- **WHEN** a Run is active as the notice shows
- **THEN** the Run continues
- **AND** the Run is not paused or cancelled

### Requirement: The notice copy comes from the greeting engine

The heading and the subline MUST come from a quiet-hours pool in the greeting engine. The line is drawn each time the notice shows. The engine MUST fill the Owner's name as it does for the new-chat greeting.

#### Scenario: Owner has a name

- **WHEN** the drawn line has a name marker and the Owner has a preferred name
- **THEN** the notice shows the preferred name in the line

#### Scenario: Owner has no name

- **WHEN** the drawn line has a name marker and no name is available
- **THEN** the notice shows the line without the name
- **AND** no marker text is visible

### Requirement: Open anyway lasts while the page stays visible

"Open Stead anyway" MUST close the notice only for the current page view. The web client MUST NOT store the dismissal. When the page becomes hidden, by a tab switch or by switching away from an installed app, the dismissal MUST end. A reload MUST also end it.

#### Scenario: Stay on the page

- **WHEN** an Owner opens anyway at 23:30 and keeps using the visible page
- **THEN** no notice shows again while the page stays visible

#### Scenario: Return after hiding the page

- **WHEN** an Owner opens anyway at 23:30, switches to another tab or app, and returns at 23:40
- **THEN** the notice shows again

#### Scenario: Reload

- **WHEN** an Owner opens anyway at 23:30 and reloads at 23:35
- **THEN** the notice shows again

### Requirement: Wellbeing settings edit the window

The Settings area MUST have a "Wellbeing" section with one on and off switch for quiet hours. When the switch is on, the section MUST show one row with a start and an end, in 15-minute steps. The section MUST NOT offer a schedule for single days.

#### Scenario: Switch on

- **WHEN** an Owner with no window switches quiet hours on
- **THEN** the window is set from 23:00 to 07:00
- **AND** the row shows both times

#### Scenario: Switch off

- **WHEN** an Owner switches quiet hours off
- **THEN** the stored window is deleted
- **AND** the row is hidden

#### Scenario: Change a time

- **WHEN** an Owner picks a new start or end
- **THEN** the window saves at once
- **AND** a toast says "Quiet hours updated"

#### Scenario: Save fails

- **WHEN** a save is rejected or the request fails
- **THEN** the controls return to the stored values
- **AND** a toast says the update failed

#### Scenario: Next-day hint

- **WHEN** the end is earlier than the start
- **THEN** the row shows a "next day" hint after the end

#### Scenario: Summary line

- **WHEN** the window runs from 23:00 to 06:30
- **THEN** a summary line says "Every day, 7 h 30 min"

#### Scenario: Equal bounds cannot be picked

- **WHEN** an Owner opens the end choices
- **THEN** the option equal to the start is disabled
- **AND** the same holds for the start choices

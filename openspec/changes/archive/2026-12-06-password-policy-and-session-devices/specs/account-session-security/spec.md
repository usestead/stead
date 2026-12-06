# Spec Delta

## MODIFIED Requirements

### Requirement: Active sign-in sessions

Stead MUST show only the active sign-in sessions of the authenticated user in Account settings. Stead MUST mark the current session. Each session MUST show separate creation and last recorded activity details: time, IP address, and User-Agent. The User-Agent can be in an expandable details area of the session. Stead MUST identify values that it did not record.

#### Scenario: Show two active sessions

- **WHEN** a user opens Account settings with two active sessions and one expired session
- **THEN** Stead shows the two active sessions and marks this session
- **AND** Stead shows creation and last recorded activity as separate records

#### Scenario: No recorded activity for an older session

- **WHEN** Stead has creation data but no activity record for a session
- **THEN** Stead shows the creation data and identifies the activity data as not recorded

#### Scenario: Isolate session details

- **WHEN** users A and B have active sessions and user A requests session details
- **THEN** Stead returns no session details for user B

## ADDED Requirements

### Requirement: Session device summary

Account settings MUST show a device summary for each active session. Stead MUST derive the summary from the recorded User-Agent values. The summary MUST NOT replace the recorded values, which stay available for each session.

#### Scenario: Summarize a known browser

- **WHEN** the last recorded activity of a session has the User-Agent of Safari on iOS 18.2 on an iPhone
- **THEN** the session shows Safari, iOS 18.2, and a phone device type
- **AND** the user can show the raw User-Agent values of that session

#### Scenario: Use creation data without activity

- **WHEN** a session has no activity record
- **THEN** Stead derives the summary from the creation User-Agent

#### Scenario: Unknown User-Agent

- **WHEN** Stead cannot identify a browser or an operating system in the User-Agent
- **THEN** the session shows an unknown device
- **AND** the raw User-Agent values stay available

#### Scenario: Different device at creation

- **WHEN** the creation User-Agent and the activity User-Agent give different summaries
- **THEN** the session details show both summaries

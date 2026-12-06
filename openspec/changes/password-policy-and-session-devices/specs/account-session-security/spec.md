# Spec Delta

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

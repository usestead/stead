# account-session-security

## Purpose

This capability lets a user inspect and revoke sign-in sessions and replace a local password. It gives password managers a standard URL for the password page.

## Requirements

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

### Requirement: Record recent session activity

Stead MUST record the time, IP address, and User-Agent of an HTTP request that passes the session guard as one sample. Stead MUST record at most one sample per session in 60 seconds. WebSocket upgrades and server heartbeats MUST NOT create samples. Samples MUST NOT change creation data or the conditions for session expiry.

#### Scenario: Record a change of network

- **WHEN** a request arrives from a different IP address after the sample interval
- **THEN** Stead records the time, IP address, and User-Agent from that request
- **AND** the creation record does not change

#### Scenario: Requests inside the sample interval

- **WHEN** a second qualifying request arrives less than 60 seconds after the last sample
- **THEN** Stead keeps the last sample intact

#### Scenario: Heartbeat without a request

- **WHEN** the server checks a live WebSocket for validity without a new qualifying request
- **THEN** the last recorded activity does not change

### Requirement: Revoke other sign-in sessions

Account settings MUST let the user revoke one other session or all other sessions. Revocation MUST NOT end the current session or revoke a different user's session. Stead MUST reject new authenticated requests from a revoked session. An open live WebSocket MUST close at its next successful session recheck.

#### Scenario: Revoke one other session

- **WHEN** a user revokes a different session from Account settings
- **THEN** that session can no longer make an authenticated request
- **AND** the current session and other valid sessions continue to work

#### Scenario: Sign out all other sessions

- **WHEN** a user selects **Sign out other sessions**
- **THEN** no other session for the user can make a new authenticated request
- **AND** this session continues to work

#### Scenario: Reject cross-user revocation

- **WHEN** user A sends a revocation request with the session ID of user B
- **THEN** the session of user B remains valid
- **AND** the response does not disclose whether that session exists

### Requirement: Change an existing local password

Stead MUST require cookie authentication and the current password. Stead MUST limit verification attempts. Stead MUST apply its password policy to the new password. Stead MUST update the password, rotate this session's token, and revoke all other sessions in one transaction. An account without a local password MUST NOT use this operation to set one.

#### Scenario: Keep this browser signed in

- **WHEN** a user submits the correct current password and a valid new password
- **THEN** this browser stays signed in and can reconnect to live updates
- **AND** the old token for this session and the tokens for all other sessions no longer authorize new requests
- **AND** a new sign-in accepts the new password but not the old password

#### Scenario: Reject an incorrect password without local sign-out

- **WHEN** a signed-in user submits an incorrect current password
- **THEN** Stead rejects the request without a password or session change
- **AND** the form shows the rejection and this browser stays signed in

#### Scenario: Prevent a stale password from issuing a session

- **WHEN** sign-in verifies the old password before the password changes but tries to issue a session after the change
- **THEN** Stead does not issue a session from that verification

#### Scenario: New password is equivalent to the current password

- **WHEN** the proposed password matches the current password hash
- **THEN** Stead rejects the request without a password or session change

#### Scenario: New password exceeds the byte limit

- **WHEN** the proposed password exceeds 72 UTF-8 bytes
- **THEN** Stead rejects the request without a password or session change

#### Scenario: Account has no local password

- **WHEN** a user without a local password requests a password change
- **THEN** Stead does not set a password or change any session

### Requirement: Password page discovery

The web origin MUST return `302` from `/.well-known/change-password` to a protected password page on that origin. The redirect MUST NOT require a session. The status-code reliability probe MUST return `404` without a session. The password page MUST use `current-password` and `new-password` autocomplete values for their respective fields.

#### Scenario: Discover the page before sign-in

- **WHEN** a password manager requests `/.well-known/change-password` without a session
- **THEN** Stead returns `302` to the password page
- **AND** a user who follows the redirect can sign in and return to that page

#### Scenario: Check status-code reliability

- **WHEN** a client requests `/.well-known/resource-that-should-not-exist-whose-status-code-should-not-be-200`
- **THEN** Stead returns `404` without a sign-in redirect

#### Scenario: Identify password fields

- **WHEN** a user opens the password form
- **THEN** the current password field uses `autocomplete="current-password"`
- **AND** the new password and confirmation fields use `autocomplete="new-password"`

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

# Spec Delta

## Purpose

This capability defines the rules for a new local password at registration and password change. It also defines the bundled breached-password list and the warning after a sign-in with a weak password.

## ADDED Requirements

### Requirement: Password length

Registration and password change MUST accept a new password only when it has at least 15 characters and at most 72 UTF-8 bytes. Stead MUST NOT require character classes, such as digits, symbols, or uppercase letters.

#### Scenario: Reject a short password at registration

- **WHEN** a person registers with a 14-character password
- **THEN** Stead rejects the request and creates no user

#### Scenario: Accept a long password without character classes

- **WHEN** a person registers with a 20-character password of lowercase letters and spaces that is not in the breached-password list
- **THEN** Stead creates the user

#### Scenario: Measure the upper limit in bytes at registration

- **WHEN** a person registers with 40 characters that use 80 UTF-8 bytes
- **THEN** Stead rejects the request and creates no user

#### Scenario: Reject a short password at password change

- **WHEN** a user submits the correct current password and a 14-character new password
- **THEN** Stead rejects the request without a password or session change

### Requirement: Breached-password list

Registration and password change MUST reject a new password that is in the bundled breached-password list. The list MUST be part of the installation. The check MUST NOT send the password or its hash outside the installation.

#### Scenario: Reject a breached password at registration

- **WHEN** a person registers with a password from the breached-password list
- **THEN** Stead rejects the request with a breached-password reason and creates no user

#### Scenario: Reject a breached password at password change

- **WHEN** a user submits the correct current password and a new password from the breached-password list
- **THEN** Stead rejects the request without a password or session change

#### Scenario: No outbound request

- **WHEN** Stead checks a new password against the breached-password list
- **THEN** Stead makes no network request for that check

### Requirement: Breached-password list integrity

The installation MUST NOT start when the breached-password list is missing or fails its integrity check. Stead MUST NOT accept a new password without the list check.

#### Scenario: Missing list

- **WHEN** the API starts and the breached-password list file is absent
- **THEN** the API process exits with an error that names the list

#### Scenario: Corrupt list

- **WHEN** the API starts and the breached-password list fails its integrity check
- **THEN** the API process exits with an error that names the list

### Requirement: Context-specific words

Registration and password change MUST reject a new password that contains the email local part or a display name word. This applies only to a part with at least 4 characters. Stead MUST also reject a new password that contains `stead`. The comparison ignores case.

#### Scenario: Reject the email local part

- **WHEN** a person registers as `leon0399@example.com` with a password that contains `Leon0399`
- **THEN** Stead rejects the request with a context-word reason

#### Scenario: Ignore a short local part

- **WHEN** a person registers as `al@example.com` with a password that contains `al` and meets the other rules
- **THEN** Stead creates the user

#### Scenario: Reject a display name word at password change

- **WHEN** a user with the display name `Ada Lovelace` submits a new password that contains `lovelace`
- **THEN** Stead rejects the request without a password or session change

#### Scenario: Reject the service name

- **WHEN** a person registers with a password that contains `STEAD`
- **THEN** Stead rejects the request with a context-word reason

### Requirement: Weak-password warning after sign-in

After a successful password sign-in, Stead MUST check the submitted password against the password rules. A failure MUST mark that sign-in session with the failed rule. A failed sign-in MUST NOT check the password rules.

#### Scenario: Sign in with a breached password

- **WHEN** a user signs in with the correct password, and that password is in the breached-password list
- **THEN** the new sign-in session reports a breached-password warning
- **AND** the web app shows a warning that links to the password page

#### Scenario: Sign in with a compliant password

- **WHEN** a user signs in with the correct password, and that password meets every rule
- **THEN** the new sign-in session reports no warning

#### Scenario: Incorrect password

- **WHEN** a sign-in attempt has an incorrect password
- **THEN** Stead does not check the password rules and records no warning

#### Scenario: Older sessions

- **WHEN** a sign-in session existed before this change
- **THEN** that session reports no warning until a new sign-in creates a new session

### Requirement: Clear the weak-password warning

A successful password change MUST remove the warning from the current sign-in session. A user MUST see only the warning of their own current session.

#### Scenario: Change the password

- **WHEN** a user with a warning on the current session changes the password
- **THEN** the current session reports no warning
- **AND** the web app removes the warning

#### Scenario: Isolate the warning

- **WHEN** users A and B have sessions with warnings, and user A requests the current session
- **THEN** the response contains only the warning state of the current session of user A

### Requirement: Password strength preview

The registration page and the password page MUST show the length requirement and a strength estimate while the person types a new password. The estimate MUST NOT decide acceptance. The pages MUST state that Stead checks known breaches on submit.

#### Scenario: Show progress before submit

- **WHEN** a person types a 10-character new password
- **THEN** the page shows that the password needs 5 more characters
- **AND** the page shows a strength estimate without a request to the API

#### Scenario: Server rejection after a strong estimate

- **WHEN** the page shows a strong estimate and the API rejects the password as breached
- **THEN** the page shows the breached-password reason at the new password field

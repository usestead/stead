# Spec Delta

## Purpose

This capability defines the rules for a new local password at registration and password change. It also defines the bundled breached-password list and the warning after a sign-in with a weak password.

## ADDED Requirements

### Requirement: Password length

Registration and password change MUST accept a new password only when it has at least 15 Unicode code points and at most 72 UTF-8 bytes. Stead MUST NOT require character classes, such as digits, symbols, or uppercase letters.

#### Scenario: Reject a short password at registration

- **WHEN** a person registers with a password of 14 code points
- **THEN** Stead rejects the request with a too-short reason and creates no user

#### Scenario: Accept a long password without character classes

- **WHEN** a person registers with a password of 20 lowercase letters and spaces that is not in the breached-password list
- **THEN** Stead creates the user

#### Scenario: Measure the upper limit in bytes at registration

- **WHEN** a person registers with 40 code points that use 80 UTF-8 bytes
- **THEN** Stead rejects the request with a too-long reason and creates no user

#### Scenario: Reject a short password at password change

- **WHEN** a user submits the correct current password and a new password of 14 code points
- **THEN** Stead rejects the request without a password or session change

### Requirement: Password rule order

Stead MUST check the password rules before it checks whether the email is registered. Stead MUST report only the first failed rule in this order: too short, too long, breached, context word.

#### Scenario: Weak password for a registered email

- **WHEN** a person registers a registered email with a password of 14 code points
- **THEN** Stead rejects the request with a too-short reason

#### Scenario: Short breached password

- **WHEN** a person registers with a breached password of 11 code points
- **THEN** Stead rejects the request with a too-short reason

### Requirement: Breached-password list

Registration and password change MUST reject a new password that is in the bundled breached-password list. The list MUST be part of the installation. The check MUST NOT send the password or its hash outside the installation.

#### Scenario: Reject a breached password at registration

- **WHEN** a person registers with a password of 15 or more code points from the breached-password list
- **THEN** Stead rejects the request with a breached-password reason and creates no user

#### Scenario: Reject a breached password at password change

- **WHEN** a user submits the correct current password and a new password of 15 or more code points from the breached-password list
- **THEN** Stead rejects the request without a password or session change

#### Scenario: No outbound request

- **WHEN** Stead checks a new password against the breached-password list
- **THEN** Stead makes no network request for that check

### Requirement: Breached-password list integrity

A Stead process that serves registration, sign-in, or password change MUST NOT start when the breached-password list is missing or fails its integrity check.

#### Scenario: Missing list

- **WHEN** the API process starts and the breached-password list file is absent
- **THEN** the process exits during startup with an error that names the list

#### Scenario: Corrupt list

- **WHEN** the API process starts and the breached-password list fails its integrity check
- **THEN** the process exits during startup with an error that names the list

### Requirement: Context-specific words

Registration and password change MUST reject a new password that contains an account word or the service name `stead`, ignoring case. Account words are the parts of the email local part and of the account name, split at spaces, `.`, `-`, `_`, and `+`. Parts with fewer than 4 code points are not account words. An account word can be part of a longer word. The service name counts only as a whole word, with no letter directly before or after it.

#### Scenario: Reject the email local part

- **WHEN** a person registers as `leon0399@example.com` with a password that contains `Leon0399`
- **THEN** Stead rejects the request with a context-word reason

#### Scenario: Ignore a short part

- **WHEN** a person registers as `al.turing@example.com` with a password that contains `al` and meets the other rules
- **THEN** Stead creates the user

#### Scenario: Registration without a name

- **WHEN** a person registers without an account name
- **THEN** Stead uses only the email local part and the service name as context words

#### Scenario: Reject an account name word at password change

- **WHEN** a user with the stored account name `Ada Lovelace` submits a new password that contains `lovelace`
- **THEN** Stead rejects the request without a password or session change

#### Scenario: Reject the service name

- **WHEN** a person registers with a password that contains `STEAD-2026`
- **THEN** Stead rejects the request with a context-word reason

#### Scenario: Allow the service name inside a word

- **WHEN** a person registers with the password `we-chose-this-instead-2718x`
- **THEN** Stead creates the user

### Requirement: Weak-password warning after sign-in

After a successful password sign-in, Stead MUST check the submitted password against the password rules. A failure MUST mark the new sign-in session with the failed rule. A failed sign-in MUST NOT check the password rules.

#### Scenario: Sign in with a breached password

- **WHEN** a user signs in with the correct password, and that password of 15 or more code points is in the breached-password list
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
- **THEN** that session reports no warning

### Requirement: Clear the weak-password warning

A successful password change MUST remove the warning from the current sign-in session. Stead MUST NOT return the warning of a session that belongs to a different user.

#### Scenario: Change the password

- **WHEN** a user with a warning on the current session changes the password
- **THEN** the current session reports no warning
- **AND** the web app removes the warning

#### Scenario: Isolate the warning

- **WHEN** users A and B have sessions with warnings, and user A requests session details
- **THEN** the response contains no warning state of a session of user B

### Requirement: Password strength preview

The registration page and the password page MUST show the length requirement and a strength estimate while the person types a new password. The estimate MUST NOT decide acceptance. The pages MUST state that Stead checks known breaches on submit.

#### Scenario: Show progress before submit

- **WHEN** a person types a new password of 10 code points
- **THEN** the page shows that the password needs 5 more characters
- **AND** the page shows a strength estimate without a request to the API

#### Scenario: Server rejection after a strong estimate

- **WHEN** the page shows a strong estimate and the API rejects the password as breached
- **THEN** the page shows the breached-password reason at the new password field

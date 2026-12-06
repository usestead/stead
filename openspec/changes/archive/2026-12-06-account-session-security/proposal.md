# Proposal

## Why

Stead can revoke sign-in sessions through its API, but the Account screen cannot show which sessions exist or revoke one without signing out everywhere. Owners also cannot replace a compromised local password from the web app.

## What Changes

- Show active sign-in sessions in Settings → Account → Security. Mark the current session and show separate creation and last recorded activity details. Reuse the existing API to revoke one other session or all other sessions.
- Let an owner change an existing local password after verification. Rotate the current session token and revoke all other sessions as part of the same operation.
- Expose the password-change page through the W3C well-known redirect on the web origin. Keep the form protected and add password-manager autocomplete hints.
- Keep periodic revalidation for already-open live WebSockets. Prompt cutoff is [#2185](https://github.com/usestead/stead/issues/2185). Password recovery and first-time local password setup are outside this change.

## Capabilities

### New Capabilities

- `account-session-security`: Inspect and revoke sign-in sessions, change an existing local password, and discover the password page.

### Modified Capabilities

None.

## Impact

- [#2184](https://github.com/usestead/stead/issues/2184) records the agreed scope and acceptance.
- API: additional owner-scoped session metadata, password change, and coordination with session issuance. The session table gains nullable activity fields.
- Web: account settings, the protected password page, and two public well-known responses. No new dependency is planned.

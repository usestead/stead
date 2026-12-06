# Proposal

## Why

Stead accepts any password of 8 or more characters, so `password123` and
other known-breached passwords are valid at registration and on change. A
password is the only sign-in factor, so NIST SP 800-63B-4 asks for at least
15 characters and a breached-password blocklist. It also says a verifier
must not require character classes. Account settings show the raw User-Agent for
each sign-in session, which an owner cannot scan to recognize a device. The
password page breadcrumb stops at the Account section and omits the page.

Leo decided the scope in a grilling round in the delivery session on
2026-12-06. No issue tracks this change, at his direction.

## What Changes

- **BREAKING** for new passwords: registration and password change require
  15 to 72 UTF-8 bytes, reject passwords in a bundled breached-password
  list, and reject passwords that contain the email local part, a display
  name word, or `stead`. There are no character-class rules. Existing
  passwords keep working.
- Registration measures the 72-byte limit in UTF-8 bytes, as password
  change already does. Today `RegisterDto` counts characters, so a
  multibyte password can pass the check and bcrypt silently truncates it.
- After a successful sign-in, Stead checks the submitted password against
  the same policy. On a failure, the sign-in session records a warning
  and the web app shows a banner that links to the password page until
  the owner changes the password.
- The registration and password pages show a live strength estimate and
  the length requirement. The estimate is advisory; the API decides.
- An API or worker process that loads authentication refuses to start
  when the bundled breached-password list is missing or invalid.
- Each session row in Account settings leads with a device summary parsed
  from the User-Agent, such as "Safari on iPhone · iOS 18.2". The raw
  User-Agent values move into an expandable details area.
- The password page breadcrumb shows Settings › Account & security ›
  Change password, with the middle crumb as a link.

Non-goals, each tracked as a follow-up decision rather than built here:
GeoIP location for session IPs; a full local Pwned Passwords index;
User-Agent Client Hints; a live breach-check endpoint; a server-side
strength score; forced password reset; and the HIBP range API.

## Capabilities

### New Capabilities

- `password-policy`: the rules a new local password must meet at
  registration and password change, the bundled breached-password list,
  the strength preview on both pages, and the weak-password warning after
  sign-in.

### Modified Capabilities

- `account-session-security`: sessions show a device summary derived from
  the recorded User-Agent values.

## Impact

- API: `apps/api/src/auth` (DTOs, `AuthService.register`, `login`,
  `changePassword`, session responses), a new password policy provider and
  a committed breached-password filter file under `src/auth/passwords/`,
  a filter build script in `scripts/`, and a nullable
  `sessions.password_check` column with its generated migration.
  OpenAPI and the generated web client change.
- Web: register page, password page, settings session list, the signed-in
  shell banner, and `SectionPage`/`SectionHeader` breadcrumbs.
- Dependencies: `bowser` 2.15.1 (MIT) in `apps/api`; `@zxcvbn-ts/core`
  4.3.0, `@zxcvbn-ts/language-common` 4.2.0, and `@zxcvbn-ts/language-en`
  4.1.2 (MIT) in `apps/web`. All are older than the 7-day release-age gate.
- Data: the breached-password list derives from Have I Been Pwned's Pwned
  Passwords corpus, which needs attribution.
- Tests: about 36 API test files and the e2e registration helper use
  passwords that the new rules reject. They move to one shared compliant
  test password in the API layer.
- Docs: threat model, operator auth documentation, and the changeset.

# Design

## Context

See proposal.md for the motivation. `RegisterDto` and `ChangePasswordDto`
enforce `@MinLength(8)`. Registration bounds the maximum with
`@MaxLength(72)`, which counts characters. Password change checks 72 UTF-8
bytes in `AuthService.verifyPasswordChange`. `AuthService.login` has the
plaintext only after `passwordService.compare` succeeds. `issueSession` is
shared by registration and sign-in. `toSessionResponse` builds the single
`SessionResponse` shape for the session list, `sessions/current`, and the
token response. Nest copies non-TypeScript assets through
`nest-cli.json` `compilerOptions.assets`. Settings breadcrumbs come from
`SectionHeader`, which the layout renders from `usePathname()` and the area
definition, so a page cannot pass its title to it.

## Goals / Non-Goals

**Goals:**

- One server-side password rule set, used by registration, password change,
  and the sign-in warning.
- A breach check with no runtime network dependency and fail-closed startup.
- Device summaries as a read-time projection of stored User-Agent values.

**Non-Goals:**

- No new public endpoint. The strength preview needs no server call.
- No change to how activity samples are recorded.
- No re-hash or forced reset of existing passwords.

## Decisions

### D1: One policy provider in the API

`PasswordPolicyService` in `apps/api/src/auth/passwords/`, next to
`password.service.ts`, exposes
`check(password, { email, name }): PasswordRuleFailure | null`, where
`PasswordRuleFailure` is `too_short | too_long | breached | context_word`.
It is a class because it owns the loaded filter (D2). The subfolder keeps
the module root an interface under the `module-root-is-interface`
dependency-cruiser rule.

- Rules run in that order and the first failure wins.
- The minimum counts Unicode code points (`[...password].length`). The
  maximum counts UTF-8 bytes. The web preview counts code points too (D6).
- Account words split the email local part and `users.name` at spaces,
  `.`, `-`, `_`, and `+`, and keep parts of 4 or more code points.
  Matching is a case-insensitive substring test. A null name adds no words.
  The service name `stead` matches only as a whole token, with no ASCII
  letter directly before or after it, so `instead` stays valid.
- Registration passes the submitted email and name. Password change and
  sign-in pass the stored email and `users.name`.
- Registration runs the check before the email existence lookup.

The DTOs keep only a generous transport bound (`@MaxLength(1024)`) against
oversized bodies.

Alternative: class-validator decorators per rule. Rejected because the
breach and context rules need the email and name, and the sign-in warning
must reuse the same check outside DTO validation.

Rejections are `400 Bad Request` with a documented password-error envelope:
`{ statusCode, message, code }`, where `code` is one of
`password_too_short`, `password_too_long`, `password_breached`, or
`password_context_word`. The messages are new:

- "Use at least 15 characters."
- "Use at most 72 bytes."
- "This password is common or appears in known data breaches. Choose another."
- "Don't use your name, email, or the service name in your password."

The web form attaches the reason to the new password field by `code`. The
envelope is declared in OpenAPI, as the existing coded errors are.

### D2: Bloom filter file with a pinned digest

The list is a Bloom filter over the SHA-1 password hashes that the Pwned
Passwords corpus publishes, for its 1,000,000 most frequent entries. At a false-positive rate of
0.1%, it needs about 14.4M bits (about 1.8 MB) and 10 hash functions. Bit
indices use double hashing over the first 16 bytes of the SHA-1 digest, so
the check needs no second hash. The file has a small header (magic,
version, bit count, hash count, entry count, corpus snapshot date)
followed by the bit array. It lives at
`apps/api/src/auth/passwords/breached-passwords.bloom` and ships through a
new `nest-cli.json` assets entry.

`PasswordPolicyService.onModuleInit` reads the file and compares its
SHA-256 digest with a constant in the service. A missing file, a header
mismatch, or a digest mismatch throws. Nest runs `onModuleInit` inside
`NestFactory.create`, so the API and any worker process that loads
`AuthModule` exit during bootstrap, before they serve a request. The check
never loads lazily, so a bad file cannot block sign-in at first use.
Refreshing the list changes the file and the constant in one commit.

A false positive rejects a password that is not in the corpus. At 0.1%,
the user picks another password, and the message stays accurate in spirit:
the password is not accepted because of the breach list.

Alternatives:

- Sorted array of truncated hashes: about 8 MB for 1M 8-byte prefixes,
  four times the size for exactness that this check does not need.
- `bloom-filters` npm package: a dependency for about 40 lines of bit
  arithmetic, and its serialization format is JSON. Rejected under
  CODING_STANDARDS reuse order, because the platform crypto and a
  `Uint8Array` cover it.
- HIBP range API and the `@zxcvbn-ts/matcher-pwned` package: both call
  `api.pwnedpasswords.com` at runtime. Rejected in the scoping round.

### D3: Filter build script

`scripts/build-breached-password-filter.mjs`, matching the other root
scripts, fetches every range of the Pwned Passwords range API (the source
the official `haveibeenpwned-downloader` uses, one `SUFFIX:COUNT` line per
entry), keeps the top 1M entries by count with a bounded min-heap, breaks
count ties by ascending hash, and writes the filter and its digest. The
fetch date is the corpus snapshot date. It goes into the header and the
operator documentation. A maintainer runs the script by hand, and neither
the API at runtime nor CI ever runs it. Given the recorded snapshot, the
output is byte-for-byte reproducible, so the binary counts as generated
churn. A reviewer cannot cheaply regenerate it, because the build makes
about 1M requests. The PR therefore reports the header fields and the
digest. The Pwned Passwords corpus is published under CC BY 4.0. The layer
verifies that license on the HIBP site when it builds the file and records
the attribution in the operator documentation.

### D4: Sign-in warning on the session row

A generated migration adds nullable `sessions.password_check text`, with a
check constraint that admits the four `PasswordRuleFailure` values. After
a successful compare, `login` calls `check` with the stored email and
name and passes the result to `issueSession`, which carries it inside the
`createForPassword` input. The existing account-lock recheck of
`verifiedHash` therefore still fences a stale sign-in. Registration always
passes `null`, because its password already passed. `rotatePassword` sets
the current session's value to `null` in the same transaction that changes
the password. `rotatePassword` already deletes every other session, so no
other row needs clearing. `SessionResponse` gains `passwordCheck`, so the
owner also sees it on their other sessions. `sessions` has no RLS. The
session reads that return the column already filter on the authenticated
user id, as they do for the other session fields, and the isolation
scenario tests that filter.

Alternatives: a flag only in the sign-in response, lost on reload; and a
column on `users`, which goes stale when the list is refreshed. Leo chose
the session row.

### D5: Device summary in the API with `bowser`

`toSessionResponse` adds `device` and `activityDevice`, each
`{ browser, browserVersion, os, osVersion, deviceType } | null`, parsed
from `userAgent` and `activityUserAgent` with `bowser` 2.15.1 (MIT).
`browserVersion` keeps only the major version. A field that `bowser` cannot
identify is `null`. A value with no browser and no operating system
becomes `null` for the whole summary, and the web app shows
"Unknown device".

Alternatives: `ua-parser-js` 2.x, which is AGPL-3.0-or-later and
incompatible with Stead's MIT license; `my-ua-parser`, an MIT fork with no
release since 2024; and parsing in the web client, which Leo rejected so
that every client gets the same projection.

### D6: Strength preview with zxcvbn-ts

A shared `NewPasswordField` in `apps/web` wraps the new-password input on
the registration and password pages. It loads `@zxcvbn-ts/core` and the
`common` and `en` dictionaries with a dynamic import on first focus, so
other routes do not pay their size. It passes the account words of D1 and
`stead` as `userInputs`, split by the same rule. The preview treats
`stead` as a hint only, so it can flag `instead` that the API accepts. It counts remaining
characters to 15 in code points, as the API does, and shows the zxcvbn
score as a bar, and the fixed line that breaches are checked
on submit. It shows no character-class checklist. The client copy of the
context words is a preview of D1. The API remains the authority.

### D7: Breadcrumb sub-pages in the area definition

`RailSection` gains an optional `pages: Array<{ href, label }>`. The
Account section declares `/settings/account/password` as
"Change password". `SectionHeader` renders a third crumb when a page
matches, and the section crumb becomes a link to the section `href`. A
`parent` prop on `SectionPage` would not work, because the layout renders
the header outside the page.

## Risks / Trade-offs

- [The minimum rises from 8 to 15, which rejects passwords that users
  expect to work] → The preview shows remaining characters before submit,
  and existing passwords keep signing in, with a warning.
- [Every list refresh adds about 1.8 MB to git history] → Refresh rarely
  and on purpose. The full local index stays a backlog item.
- [The bundled list covers far fewer than 1M passwords that pass the
  length rule. Most of the corpus head is shorter than 15 code points,
  which the length rule already rejects. The corpus publishes only hashes,
  so the build cannot filter by length.] → Moderate confidence, unmeasured.
  The length rule carries most of the protection, and the list catches
  long, common phrases. The full local index closes the gap later. Measure
  the share after the first build by checking the filter against a public
  list of long common passphrases, and report it in the API layer PR.
- [A short display name word or local part rejects many passwords] → The
  rule ignores parts under 4 characters, and the reason names the rule so
  the user can adjust.
- [`bowser` mislabels a rare User-Agent] → The raw values stay visible in
  the details area as evidence.

## Migration Plan

The column is additive and nullable. Deploy the migration with the API
layer. Rollback reverts the code; the unused nullable column is harmless,
and pre-launch policy allows removing it later. Existing sessions keep
`password_check = null` until their next sign-in.

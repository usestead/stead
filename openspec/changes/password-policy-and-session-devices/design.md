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

### D1: One policy function in the API

`apps/api/src/auth/password-policy.ts` exports
`checkPassword(password, { email, name }): PasswordRuleFailure | null`, where
`PasswordRuleFailure` is `too_short | too_long | breached | context_word`.
Rules run in that order and the first failure wins. The DTOs keep only a
generous transport bound (`@MaxLength(1024)`) against oversized bodies.
The 15-character minimum counts Unicode code points (`[...password].length`),
so a password of combining or astral characters is not undercounted by
UTF-16 length.

Alternative: class-validator decorators per rule. Rejected because the
breach and context rules need the email and name, and the sign-in warning
must reuse the same function outside DTO validation.

Rejections stay `400 Bad Request` with the existing message text and add a
stable `code` (`password_too_short`, `password_too_long`,
`password_breached`, `password_context_word`), so the web form can attach
the reason to the new password field without parsing English text.

### D2: Bloom filter file with a pinned digest

The list is a Bloom filter of SHA-1 password hashes, the Pwned Passwords
format, for the 1,000,000 most frequent entries. At a false-positive rate of
0.1%, it needs about 14.4M bits (about 1.8 MB) and 10 hash functions. Bit
indices use double hashing over the first 16 bytes of the SHA-1 digest, so
the check needs no second hash. The file has a small header (magic,
version, bit count, hash count, entry count, source date) followed by the
bit array. It lives at `apps/api/src/auth/breached-passwords.bloom` and
ships through `nest-cli.json` assets.

At module initialization, the API reads the file and compares its SHA-256
digest with a constant in `password-policy.ts`. A missing file, a header
mismatch, or a digest mismatch throws, so the process exits during
bootstrap. Refreshing the list changes the file and the constant in one
commit.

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

`scripts/build-breached-password-filter.ts` reads a local download
produced by the official `haveibeenpwned-downloader` (one `HASH:COUNT`
line per entry), keeps the top 1M entries by count with a bounded
min-heap, and writes the filter and its digest. It runs manually on a
maintainer machine. CI never runs it, because the corpus is about 40 GB.
The script output is reproducible from a given corpus snapshot, so the
binary counts as generated churn. The Pwned Passwords corpus is published
under CC BY 4.0. The layer verifies that license on the HIBP site when it
builds the file and records the attribution in the operator documentation.

### D4: Sign-in warning on the session row

A generated migration adds nullable `sessions.password_check text`, with a
check constraint that admits the four `PasswordRuleFailure` values. After
a successful compare, `login` calls `checkPassword` with the stored email
and name and passes the result to `issueSession`. Registration always
passes `null`, because its password already passed. `rotatePassword` sets
the current session's value to `null` in the same transaction that changes
the password. `SessionResponse` gains `passwordCheck`. Existing RLS on
`sessions` keeps it owner-scoped, as it does the other session fields.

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
other routes do not pay their size. It passes the email local part, the
name words, and `stead` as `userInputs`. It shows remaining characters to
15, the zxcvbn score as a bar, and the fixed line that breaches are checked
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
- [The top 1M misses rarer breached passwords] → Sign-in is rate-limited,
  so online guessing reaches only the head of the corpus. The full index
  closes the gap later.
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

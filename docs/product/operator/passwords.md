---
summary: "The password rules for registration and password change, the bundled breached-password list, its attribution, and how a maintainer rebuilds it"
read_when:
  - you need to know which passwords Stead accepts
  - the API process exits at startup naming the breached-password list
  - you refresh the breached-password list
---

# Account passwords

Stead accepts a new local password at registration and password change only
when it meets these rules. It checks them in this order and reports the first
failure.

1. At least 15 Unicode code points.
2. At most 72 UTF-8 bytes. bcrypt hashes only the first 72 bytes.
3. Not in the breached-password list.
4. Contains no account word and no whole-word `stead`, ignoring case. A
   letter directly before or after `stead`, as in `instead`, makes it part
   of another word. Account words are
   the parts of the email local part and the account name, split at spaces,
   `.`, `-`, `_`, and `+`. Parts under 4 code points are ignored.

Stead requires no character classes. It checks the rules before it looks up
the email, so a registration rejection reveals nothing about registered emails. The API
answers `400` with `{ statusCode, message, code }`. The `code` is
`password_too_short`, `password_too_long`, `password_breached`, or
`password_context_word`.

Existing passwords keep working. After a sign-in with the correct password,
Stead checks the same rules and marks the new session with the failed rule.
A password change clears the mark on the current session.

## Breached-password list

The list is a Bloom filter over the SHA-1 hashes of the 1,000,000 most frequent
entries of the Pwned Passwords corpus. The file ships inside the API build.
The check runs in the API process. It sends no password or hash to any
service.

The API loads the file during startup and compares its SHA-256 digest with the
digest pinned in the source. A missing, truncated, or altered file stops the
process before it serves a request, and the error names the list. Fix it by
restoring the build artifact. Do not edit the file.

The filter has a false-positive rate near 0.1%. A password that is not in the
corpus can be rejected as breached, and the owner then picks another.

The header of the file records the snapshot date of the corpus. The bundled
filter uses the snapshot of 2026-12-06 and holds the 1,000,000 most frequent
entries, each seen at least 4,430 times in the corpus. A breached password
seen fewer times passes the check.

## Attribution

The list derives from Pwned Passwords by Troy Hunt, published through
[Have I Been Pwned](https://haveibeenpwned.com/Passwords) under the Creative
Commons Attribution 4.0 International license
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). Stead changed the
data: it kept the most frequent entries and stored them in a Bloom filter.

## Rebuild the list

Only a maintainer rebuilds the list, on a workstation. The API never calls
Have I Been Pwned at runtime, and CI never runs the build.

```bash
node scripts/build-breached-password-filter.mjs --concurrency 160 \
  --checkpoint .agents/notes/tmp/filter.checkpoint
```

The script reads every range of the Pwned Passwords range API, keeps the most
frequent entries, and breaks count ties by ascending hash. It writes
`apps/api/src/auth/passwords/breached-passwords.bloom` and prints the file
digest. The download is about 35 GB and is limited by the network: about an
hour on a fast wired link. With `--checkpoint`, the script saves its progress
every 10,000 ranges, and the same command resumes an interrupted run. Update `LIST_SHA256` in
`apps/api/src/auth/passwords/password-policy.service.ts` and this page's
snapshot date in the same commit.

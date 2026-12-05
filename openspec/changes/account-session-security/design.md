# Design

## Context

`AuthController` already lists and revokes sessions. `SessionsRepository` enforces owner scope for management and checks both absolute and idle expiry. `AuthService` uses `lastSeenAt` for idle expiry. The live gateway calls the same token validator from its heartbeat, so `lastSeenAt` is not a request activity record. The Account screen has a password placeholder and a sign-out-everywhere action.

## Goals / Non-Goals

- Reuse the existing session store, owner scope, proxy trust, password policy, and cookie flow.
- Keep an open browser usable after rotation. Do not design password recovery or a new live invalidation protocol ([#2185](https://github.com/usestead/stead/issues/2185)).

## Decisions

1. **Keep the activity sample separate from idle expiry.** Keep creation fields and `lastSeenAt` intact. Add nullable sample time, IP, and User-Agent. Capture the sample from authenticated HTTP requests after token validation, using the same metadata extraction as login. Atomically claim the sample only if no sample exists or the last sample is at least 60 seconds old. Record all three values from that request, including null for missing values. Use a read-only fast path inside that interval. Cap untrusted User-Agent data and render it as text. Do not infer metadata for existing sessions or turn the heartbeat into a sample.
2. **Serialize local password changes with password-based session issuance.** Do expensive password hashing and comparison before the write transaction. Inside it, lock the account row and check the exact credential version verified outside it. Both local sign-in and password change must use that boundary. In the change transaction, also confirm the caller's exact token is still active, replace the hash, replace the current token hash, and revoke other sessions. Reuse the current session ID, creation metadata, and absolute expiry. A stale verification must not win a concurrent rotation. Do not retry with a stale verification. An incorrect current password is a form error, not a session-end response. Rate-limit the verification path and use the existing cookie policy. Return the replacement only in the HttpOnly cookie. Do not put either password or a token in the response body or logs.
3. **Reconnect with the replacement cookie.** A socket on the old token can close with the existing session-ended signal. Before sending the browser to sign-in for that signal, confirm that its current cookie no longer authorizes it. Reconnect if the cookie still works. This also covers other tabs that share the cookie. Do not weaken the server's rejection of the old token.
4. **Keep discovery public and the page protected.** At the web origin, make only the exact discovery and probe routes bypass the cookie-presence gate. Return a fixed same-origin `302` and a real `404`, respectively. Use the existing same-origin sign-in callback for the protected destination. The probe must not redirect to sign-in. Follow [W3C section 3](https://www.w3.org/TR/change-password-url/#semantics) and [web.dev](https://web.dev/articles/change-password-url).

## Risks / Trade-offs

- **Cross-user access:** derive ownership from authentication, keep datastore owner scope, and test that another user's session neither appears nor can be revoked. Forwarded IPs are evidence only, not authorization.
- **Credential and session races:** test both commit orders for stale password sign-in against rotation. Also test concurrent changes, revoked caller rejection, and successful use of the replacement cookie. A failed write must not revoke sessions or change the password. If commit succeeds but the replacement cookie never reaches the browser, sign in with the new password. Do not reactivate the old token.
- **Rollout:** apply the additive nullable schema before deploying readers or writers. Deploy the password-change API only when all sign-in handlers use its issuance fence. A mixed revision that can issue a session without the fence must not serve password changes. A rollback must disable password change before restoring any unfenced sign-in handler. Retain the nullable columns and stored password hashes.
- **Live delay:** revoked sockets still depend on successful periodic revalidation. This change does not cancel durable Runs or promise prompt cutoff of other already-open transports.

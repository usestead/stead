# Design

## Context

`AuthController` already lists and revokes sessions. `SessionsRepository` enforces owner scope for management and checks both absolute and idle expiry. `AuthService` uses `lastSeenAt` for idle expiry. The live gateway calls the same token validator from its heartbeat, so `lastSeenAt` is not a request activity record. The Account screen has a password placeholder and a sign-out-everywhere action.

## Goals / Non-Goals

- Reuse the existing session store, owner scope, proxy trust, password policy, and cookie flow.
- Keep an open browser usable after rotation. Do not design password recovery or a new live invalidation protocol ([#2185](https://github.com/usestead/stead/issues/2185)).

## Decisions

1. **Keep the activity sample separate from idle expiry.** Keep creation fields and `lastSeenAt` intact. Add nullable sample time, IP, and User-Agent. Capture the sample from HTTP requests admitted by the session guard, not WebSocket upgrades or heartbeats, using the same metadata extraction as login. Atomically claim the sample only if no sample exists or the last sample is at least 60 seconds old. Record all three values from that request, including null for missing values. Use a read-only fast path inside that interval. Cap untrusted User-Agent data and render it as text. Do not infer metadata for existing sessions or turn the heartbeat into a sample.
2. **Serialize local sign-in, password change, and user-initiated revocation.** Do password hashing and comparison outside the write transaction. Preserve legacy verification. Reject a new password greater than 72 UTF-8 bytes or one that matches the existing bcrypt hash. Inside the transaction, lock the account row and check that the locked `users.password` hash equals the hash verified before the transaction. Rotate only the row that matches the caller's owner, exact token, and active expiry bounds. Require exactly one changed row before commit. Preserve the current session ID, creation metadata, and absolute expiry. Revalidate each revocation caller's exact token inside the same account boundary. Do not retry with a stale verification. Require cookie authentication for this browser operation. An incorrect current password is a form error, not a session-end response. Rate-limit verification. Return the replacement only in the HttpOnly cookie. Do not put passwords or tokens in the response body or logs.
3. **Confirm browser auth loss before redirecting.** A socket close or delayed HTTP `401` can describe a request made with the old cookie. Coordinate auth-loss handling with the password submission in the initiating tab and any open tabs. Include browser and server-rendered auth redirects in the ordering tests. Before redirecting on a stale signal, check the browser's current cookie with a fresh read and confirm the same user. Reconnect a live socket if the cookie works. Never replay a failed mutation. Verify ordering in two tabs that share a cookie and verify that an independent revoked browser still signs out.
4. **Keep discovery public and the page protected.** At the web origin, make only the exact discovery and probe routes bypass the cookie-presence gate. Return a fixed same-origin `302` and a real `404`, respectively. Use the existing same-origin sign-in callback for the protected destination. The probe must not redirect to sign-in. Follow [W3C section 3](https://www.w3.org/TR/change-password-url/#semantics) and [web.dev](https://web.dev/articles/change-password-url).

## Risks / Trade-offs

- **Cross-user access:** derive ownership from authentication, keep datastore owner scope, and test that another user's session neither appears nor can be revoked. Forwarded IPs are evidence only, not authorization.
- **Credential and session races:** test both commit orders for stale password sign-in against rotation. Also test concurrent changes, revoked caller rejection, and successful use of the replacement cookie. A failed write must not revoke sessions or change the password. If commit succeeds but the replacement cookie never reaches the browser, sign in with the new password. Do not reactivate the old token.
- **Rollout:** apply the additive nullable schema before deploying readers or writers. Use the [coordinated deploy procedure](../../../../docs/product/operator/scaling.md) for deployment and rollback. Drain old API requests before the new revision serves traffic. Roll back the endpoint and issuance fence together after draining new requests. Retain the nullable columns and stored password hashes.
- **Live delay:** revoked sockets still depend on successful periodic revalidation. This change does not cancel durable Runs or promise prompt cutoff of other already-open transports.

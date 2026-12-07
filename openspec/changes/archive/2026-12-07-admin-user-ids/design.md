# Design

## Context

At `6be8a146d`, the Administration layout and sidebar have no installation-level check. `IdentityController` exposes the six org-unit lifecycle operations and separate membership operations. `@CurrentUser()` reads the API's authenticated session identity. `users.id` is a text key, even though new accounts normally get generated UUIDs.

## Goals / Non-Goals

Use one server decision for the web entry, every Administration page, and the organization lifecycle API. Do not introduce a database role, migration, or registration bootstrap.

## Decisions

1. Load `adminUserIds` through the existing startup configuration and published schema. Use exact internal IDs as opaque strings. Do not use email aliases, provider IDs, org roles, or a check for the first account. Do not query for account existence at startup: an unmatched ID grants nothing, and a stale entry must not prevent the installation from starting.
2. Reuse the authenticated session check and one server-side list predicate. Add `canAccessAdministration` to the `GET /auth/v1/me` response only. Do not add it to the shared public-user DTO or store it on a session. Apply the same predicate before the six lifecycle handlers access the datastore.
3. Reuse the sidebar's existing `useMe()` query without adding another request to the signed-in shell. The login response can seed that query without the flag. Show the entry only after a successful current-user response reports `true`. Use a request-bound, server-only `/me` check at each Administration page or its data boundary. A reused App Router layout does not check each navigation. The API checks every organization lifecycle request regardless of what the web app shows.
4. Keep list membership separate from organization roles. A listed user does not acquire visibility into foreign org units or gain a role there. Keep existing datastore checks and test their intersection with the list. The [Open WebUI study](../../../../docs/research/harnesses/open-webui.md#open-webui) documents administrative bypasses that this design avoids.
5. The shipped web app uses the org-unit lifecycle routes for the Administration tree and editor, not general Settings or Chats. Other API clients that call those routes must use a listed account. Keep the existing rules for shared model and Machine APIs and the separate organization membership endpoints, including self-service removal. This change limits the editor, not all organization governance.

## Risks / Trade-offs

- Browser history can restore a view the user already received, without making a server request. Revocation blocks new protected requests. It does not recall previously delivered content. Do not persist the flag as a grant or prefetch protected content for an Administration link.
- An empty or mistaken list can lock out all administrators. Document how to find the internal `id` via the signed-in current-user API and how to restore access through the config file.
- A stale API process can use an old list. Restart all API replicas with the same config. The API must reject the next protected request after the new config applies, even if a browser still shows a stale screen.
- An operator with write access to the config can grant access. That is the existing installation operator trust boundary. Do not expose the list through prompts, diagnostics, or browser data.

## Migration Plan

Record the intended administrators' internal user IDs before upgrade. For a cutover or removal, take the old API replicas out of service and drain in-flight requests. Reopen traffic only after every serving replica uses the intended config and the API and web revisions match. The old schema does not accept the new key. Check direct access with one listed and one unlisted account. No stored roles or sessions need migration. For rollback, remove the new key and restore the old API and web together. Do not reopen Administration or organization lifecycle traffic if the old, broader grant is unacceptable.

## Revision history

- **v3:** Reuse the current-user endpoint and sidebar query. State what revocation can enforce on a new request and what browser history can restore.
- **v2:** Define the current-caller probe, deny page, and separate membership policy. Require traffic drain and add cached-navigation and negative HTTP coverage.
- **v1:** Define the config list, account identity source, and joint API and web cutover.

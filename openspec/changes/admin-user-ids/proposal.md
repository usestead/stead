# Proposal

## Why

Every signed-in user can open `/admin`. The organization editor relies on organization roles for most writes, and any signed-in user can create a root organization. Hiding the page alone would leave the editor's lifecycle operations available by direct API calls. See [#2234](https://github.com/usestead/stead/issues/2234).

## What Changes

- Add an optional top-level `adminUserIds` list to the operator's installation configuration. Match the signed-in user's internal Stead ID. An absent or empty list grants no access.
- **BREAKING:** Require list membership for the Administration rail entry, every `/admin` route, and the organization lifecycle API that backs the editor. Remove access based on sign-in alone, including root creation through the API. Do not infer access from existing organization roles or sign-up order.
- Add `canAccessAdministration` to the authenticated current-user response. Reuse the existing sidebar query and check the same response on protected page requests.
- Keep organization roles and datastore row-level security in force for listed users. Do not add a cross-organization bypass or change the separate membership and self-service endpoints.
- Keep the list writable only in the operator's config file. Document how to find an internal user ID and how to set it before upgrade.

## Capabilities

### Modified Capabilities

- `instance-config`: Define the list, defaults, and validation.
- `org-admin-ui`: Gate navigation and direct route access with a decision from the API.
- `org-units`: Apply the same rule to the organization lifecycle API without changing datastore permissions.

## Impact

The API, web app, config schema, and operator documentation change. The shared model and Machine APIs stay available under their existing rules. Registration policy, account management, and cross-organization cleanup from [#158](https://github.com/usestead/stead/issues/158) are out of scope. The first-registration grant suggested there is not part of this design.

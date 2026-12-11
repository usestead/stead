// Whether the build reports to Sentry. Kept apart from the SDK's config so
// code in every page's first chunk can ask without importing the SDK.
export const SENTRY_ENABLED = Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);

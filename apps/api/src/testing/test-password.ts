/**
 * The password every fixture account uses. It has at least 15 code points, is
 * not in the Pwned Passwords corpus, and contains no word of a fixture email
 * or name. e2e/support/auth-helpers.ts repeats the literal because e2e cannot
 * import from apps/api.
 */
export const TEST_PASSWORD = 'violet-quartz-harbor-2718'; // gitleaks:allow

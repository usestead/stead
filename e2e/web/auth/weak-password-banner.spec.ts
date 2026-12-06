import { escapeSqlLiteral, runSeedSql } from "../../support/seed-sql";
import { expect, loginViaUi, test } from "../../support/fixtures";

// A password of 16 characters that the bundled breached-password list
// contains, and its bcrypt hash at the API's cost (12). Registration refuses
// it, so the account is seeded with it directly.
const BREACHED = "1qaz2wsx3edc4rfv"; // gitleaks:allow

const BREACHED_HASH =
  "$2b$12$5VQ5mhQug2eFfByxvPPbCeRV3ZqbRxfLszU.omHErAFwiA9Rhu/UO"; // gitleaks:allow

// Another listed password, for the new one: it must differ from the current.
const OTHER_BREACHED = "passwordpassword"; // gitleaks:allow
const REPLACEMENT = "violet-quartz-harbor-2718"; // gitleaks:allow

test.use({ storageState: { cookies: [], origins: [] } });

test("warns after a breached-password sign-in until the password changes", async ({
  page,
  freshAccount,
}) => {
  runSeedSql(
    `UPDATE users SET password = '${escapeSqlLiteral(BREACHED_HASH)}' WHERE id = '${escapeSqlLiteral(freshAccount.id)}';`,
    freshAccount.id,
  );

  await page.goto("/login");
  await loginViaUi(page, { ...freshAccount, password: BREACHED });

  const banner = page
    .getByRole("alert")
    .filter({ hasText: "Your password is weak" });

  await expect(banner).toContainText("It appears in known data breaches.");
  await banner.getByRole("link", { name: "Change password" }).click();
  await expect(page).toHaveURL(/\/settings\/account\/password$/);

  // A password with a rule broken is refused at the field, not the form.
  await page.getByLabel("Current password").fill(BREACHED);
  await page.getByLabel("New password", { exact: true }).fill(OTHER_BREACHED);
  await page.getByLabel("Confirm new password").fill(OTHER_BREACHED);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(
    page.getByText(
      "This password is common or appears in known data breaches.",
    ),
  ).toBeVisible();
  await expect(banner).toBeVisible();

  await page.getByLabel("New password", { exact: true }).fill(REPLACEMENT);
  await page.getByLabel("Confirm new password").fill(REPLACEMENT);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Password changed." }),
  ).toBeVisible();
  await expect(banner).toBeHidden();
});

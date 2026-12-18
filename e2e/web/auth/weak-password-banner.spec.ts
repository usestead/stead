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

// The strength bar under the new password appears once zxcvbn-ts has loaded,
// which a focus starts and which takes a variable time. It pushes the submit
// button down when it lands, so a click made before it does can miss the button.
const STRENGTH_LEVEL = /^(Very weak|Weak|Fair|Good|Strong)$/;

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

  const current = page.getByLabel("Current password");
  const next = page.getByLabel("New password", { exact: true });
  const confirmation = page.getByLabel("Confirm new password");

  // The form replaces a skeleton once the account loads; wait for it, for
  // each value to be committed, and for the layout to settle before submitting.
  await expect(current).toBeEditable();

  async function change(currentPassword: string, newPassword: string) {
    await current.fill(currentPassword);
    await next.fill(newPassword);
    await confirmation.fill(newPassword);
    await expect(next).toHaveValue(newPassword);
    await expect(confirmation).toHaveValue(newPassword);
    await expect(page.getByText(STRENGTH_LEVEL)).toBeVisible();

    const response = page.waitForResponse(
      (candidate) =>
        candidate.url().endsWith("/auth/v1/password") &&
        candidate.request().method() === "POST",
    );

    await page.getByRole("button", { name: "Change password" }).click();

    return (await response).status();
  }

  // A password with a rule broken is refused at the field, not the form.
  expect(await change(BREACHED, OTHER_BREACHED)).toBe(400);
  await expect(
    page.getByText(
      "This password is common or appears in known data breaches.",
    ),
  ).toBeVisible();
  await expect(banner).toBeVisible();

  expect(await change(BREACHED, REPLACEMENT)).toBe(200);
  await expect(
    page.getByRole("status").filter({ hasText: "Password changed." }),
  ).toBeVisible();
  await expect(banner).toBeHidden();
});

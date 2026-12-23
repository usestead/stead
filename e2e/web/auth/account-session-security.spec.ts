import type { Page } from "@playwright/test";

import {
  expect,
  expectLoginPage,
  loginViaUi,
  test,
} from "../../support/fixtures";

const accountPath = "/settings/account";
const passwordPath = `${accountPath}/password`;
const discovery = "/.well-known/change-password";

const probe =
  "/.well-known/resource-that-should-not-exist-whose-status-code-should-not-be-200";

test.use({ storageState: { cookies: [], origins: [] } });

async function signInAt(
  page: Page,
  account: Parameters<typeof loginViaUi>[1],
  target: string,
) {
  await page.goto(`/login?callbackUrl=${encodeURIComponent(target)}`);
  await loginViaUi(page, account);
  await expect(page).toHaveURL(new RegExp(`${target}$`));
}

/**
 * A fresh navigation, not a reload: a revoked tab may already be leaving for
 * sign-in on its own, and a reload would race that redirect. The redirect can
 * still abort this navigation. Tolerate only that abort: the caller's sign-in
 * page assertion decides the result.
 */
async function gotoRevoked(page: Page) {
  try {
    await page.goto(accountPath, { waitUntil: "commit" });
  } catch (error) {
    if (
      !(error instanceof Error && error.message.includes("net::ERR_ABORTED"))
    ) {
      throw error;
    }
  }
}

async function submitPassword(
  page: Page,
  currentPassword: string,
  newPassword: string,
) {
  await page.getByLabel("Current password").fill(currentPassword);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Change password" }).click();
}

test("discovers the password page and returns to it after sign-in", async ({
  page,
  freshAccount,
  baseURL,
}) => {
  const redirect = await page.request.get(discovery, { maxRedirects: 0 });
  expect(redirect.status()).toBe(302);
  expect(new URL(redirect.headers().location ?? "", baseURL).pathname).toBe(
    passwordPath,
  );
  const missing = await page.request.get(probe, { maxRedirects: 0 });
  expect(missing.status()).toBe(404);
  expect(missing.headers().location).toBeUndefined();

  await page.goto(discovery);
  await expect(page).toHaveURL(
    /\/login\?callbackUrl=%2Fsettings%2Faccount%2Fpassword$/,
  );
  await loginViaUi(page, freshAccount);
  await expect(page).toHaveURL(/\/settings\/account\/password$/);

  const trail = page.getByRole("navigation", { name: "breadcrumb" });

  await expect(
    trail.getByRole("link", { name: "Account & security" }),
  ).toHaveAttribute("href", accountPath);
  await expect(trail.getByText("Change password")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByLabel("Current password")).toHaveAttribute(
    "autocomplete",
    "current-password",
  );
  await expect(
    page.getByLabel("New password", { exact: true }),
  ).toHaveAttribute("autocomplete", "new-password");
  await expect(page.getByLabel("Confirm new password")).toHaveAttribute(
    "autocomplete",
    "new-password",
  );
});

test("revokes one other session and then all remaining other sessions", async ({
  page,
  browser,
  baseURL,
  freshAccount,
}) => {
  const second = await browser.newContext({ baseURL });
  const third = await browser.newContext({ baseURL });

  try {
    const secondPage = await second.newPage();
    const thirdPage = await third.newPage();
    await signInAt(secondPage, freshAccount, accountPath);
    await signInAt(thirdPage, freshAccount, accountPath);
    await signInAt(page, freshAccount, accountPath);
    const list = page.getByRole("list", { name: "Active sessions" });
    await expect(list.getByText("This session")).toBeVisible();
    await expect(list.getByText("Signed in", { exact: true })).toHaveCount(4);
    await expect(list.getByText("Last active", { exact: true })).toHaveCount(4);

    // The raw User-Agent values stay folded until a row's details open.
    const userAgent = await page.evaluate(() => navigator.userAgent);
    await expect(list.getByText(userAgent, { exact: true })).toHaveCount(0);
    await list
      .getByRole("button", { name: /^Details of / })
      .first()
      .click();
    await expect(list.getByText("Signed in with")).toBeVisible();
    await expect(list.getByText("Last active with")).toBeVisible();
    await expect(
      list.getByText(userAgent, { exact: true }).first(),
    ).toBeVisible();

    await list
      .getByRole("button", { name: /Sign out session/ })
      .first()
      .click();

    let dialog = page.getByRole("alertdialog", {
      name: "Sign out this other session?",
    });

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await list
      .getByRole("button", { name: /Sign out session/ })
      .first()
      .click();
    await dialog.getByRole("button", { name: "Sign out session" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(3);

    await page.getByRole("button", { name: "Sign out other sessions" }).click();
    dialog = page.getByRole("alertdialog", {
      name: "Sign out other sessions?",
    });
    await dialog
      .getByRole("button", { name: "Sign out other sessions" })
      .click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "Sign out other sessions" }),
    ).toBeDisabled();
    await gotoRevoked(secondPage);
    await gotoRevoked(thirdPage);
    await expectLoginPage(secondPage);
    await expectLoginPage(thirdPage);
    await expect(page).toHaveURL(/\/settings\/account$/);
  } finally {
    await second.close();
    await third.close();
  }
});

test("keeps the rotating browser signed in after a delayed 401 and revokes an independent browser", async ({
  page,
  context,
  browser,
  baseURL,
  freshAccount,
}) => {
  const independent = await browser.newContext({ baseURL });

  try {
    const other = await independent.newPage();
    await signInAt(other, freshAccount, accountPath);
    await signInAt(page, freshAccount, passwordPath);
    const sibling = await context.newPage();
    const delayedRead = Promise.withResolvers<void>();
    const releaseRead = Promise.withResolvers<void>();
    await sibling.route(
      "**/auth/v1/sessions",
      async (route) => {
        delayedRead.resolve();
        await releaseRead.promise;
        await route.fulfill({
          status: 401,
          headers: {
            "access-control-allow-origin": new URL(sibling.url()).origin,
            "access-control-allow-credentials": "true",
          },
        });
      },
      { times: 1 },
    );
    await sibling.goto(accountPath);
    await delayedRead.promise;

    const replacement = `${freshAccount.password}-replacement`;

    try {
      await submitPassword(page, "incorrect-password", replacement);
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: "Current password is incorrect." }),
      ).toBeVisible();
      await expect(page).toHaveURL(/\/settings\/account\/password$/);
      await submitPassword(page, freshAccount.password, replacement);
      await expect(
        page.getByRole("status").filter({ hasText: "Password changed." }),
      ).toBeVisible();
    } finally {
      releaseRead.resolve();
    }

    await expect(sibling.getByText("Could not load sessions.")).toBeVisible();
    await sibling.getByRole("button", { name: "Retry sessions" }).click();
    await expect(sibling.getByText("This session")).toBeVisible();
    await other.goto(accountPath, { waitUntil: "commit" });
    await expectLoginPage(other);
  } finally {
    await independent.close();
  }
});

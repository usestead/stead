/**
 * Quiet hours browser e2e (openspec `quiet-hours`, task 2.6).
 *
 * One signed-in owner: a Chat deep link inside the window shows the notice,
 * "Open Stead anyway" closes it, hiding the page and returning shows it
 * again, and a public share stays ungated. The window is built around the
 * browser's own clock, so the test holds at any time of day. A fresh account
 * keeps the window away from every other spec.
 */

import { readyComposer } from "../../support/composer";
import { expect, loginViaUi, test } from "../../support/fixtures";
import { E2E_API_URL } from "../../support/model-server-client";

const ANSWER = "Mocked answer from the e2e model server.";

test.use({ storageState: { cookies: [], origins: [] } });

test("the quiet-hours notice covers a Chat, returns after a hide, and spares a public share", async ({
  page,
  freshAccount,
}) => {
  await page.goto("/login");
  await loginViaUi(page, freshAccount);

  const input = await readyComposer(page);
  await input.fill("Quiet hours deep link");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText(ANSWER)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/, { timeout: 15_000 });

  const chatId = new URL(page.url()).pathname.split("/").pop();

  if (!chatId) throw new Error(`Could not extract chat id from ${page.url()}`);

  const headers = { Authorization: `Bearer ${freshAccount.token}` };

  const share = await page.request.patch(
    `${E2E_API_URL}/api/v1/chats/${chatId}`,
    { headers, data: { visibility: "public" } },
  );

  expect(share.ok(), `Making chat public failed with ${share.status()}`).toBe(
    true,
  );

  // A window from about an hour before the browser's clock to about an hour
  // after it, on the 15-minute grid the API enforces.
  const minute = await page.evaluate(() => {
    const now = new Date();

    return now.getHours() * 60 + now.getMinutes();
  });

  const startMinute = (Math.floor((minute - 60) / 15) * 15 + 1440) % 1440;
  const endMinute = (Math.ceil((minute + 60) / 15) * 15) % 1440;

  const saved = await page.request.put(`${E2E_API_URL}/api/v1/me/quiet-hours`, {
    headers,
    data: { startMinute, endMinute },
  });

  expect(saved.ok(), `Setting quiet hours failed with ${saved.status()}`).toBe(
    true,
  );

  const notice = page.getByRole("dialog");

  await page.goto(`/chat/${chatId}`);
  await expect(notice).toBeVisible();
  await expect(
    notice.getByRole("button", { name: "Open Stead anyway" }),
  ).toBeFocused();

  await notice.getByRole("button", { name: "Open Stead anyway" }).click();
  await expect(notice).toBeHidden();
  await expect(page.getByRole("log").getByText(ANSWER)).toBeVisible();

  // The Page Visibility API drives the return: hide the page, then show it.
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => state,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
  await expect(notice).toBeVisible();

  // A public share lives outside the signed-in layout, so the notice never
  // covers it, even for the owner inside their window.
  await page.goto(`/shared/${chatId}`);
  await expect(page.getByText("Shared conversation · read-only")).toBeVisible();
  await expect(notice).toHaveCount(0);
});

import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "../../support/fixtures";
import { readyComposer } from "../../support/composer";
import {
  holdPrompt,
  releaseHold,
  waitForHoldArrival,
} from "../../support/model-server-client";

/** The Chat's sidebar row and its unread mark. */
function sidebarRow(page: Page, chatId: string) {
  const row = page.locator(`a[href="/chat/${chatId}"]`);

  return { row, unread: row.getByLabel("Unread reply") };
}

test("an unseen reply stays marked across a reload and clears on every device", async ({
  page,
  browser,
}) => {
  const token = randomUUID();
  await page.goto("/");
  const composer = await readyComposer(page);
  await composer.fill(holdPrompt(token, "answer while nobody looks"));
  await composer.press("Enter");
  await waitForHoldArrival(token);
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/);
  const chatId = new URL(page.url()).pathname.replace("/chat/", "");

  // The owner walks away before the reply ends.
  await page.getByRole("link", { name: "New chat" }).first().click();
  await expect(page).not.toHaveURL(new RegExp(chatId));
  await releaseHold(token);
  await expect(sidebarRow(page, chatId).unread).toBeVisible();

  await page.reload();
  await expect(sidebarRow(page, chatId).unread).toBeVisible();

  const phoneContext = await browser.newContext({
    baseURL: test.info().project.use.baseURL,
    storageState: await page.context().storageState(),
  });

  try {
    const phone = await phoneContext.newPage();
    await phone.goto("/");
    await expect(sidebarRow(phone, chatId).unread).toBeVisible();

    await sidebarRow(phone, chatId).row.click();
    await expect(phone).toHaveURL(new RegExp(`/chat/${chatId}$`));

    // The first device follows without a reload, and so does its next load.
    await expect(sidebarRow(page, chatId).row).toBeVisible();
    await expect(sidebarRow(page, chatId).unread).toHaveCount(0);
    await page.reload();
    await expect(sidebarRow(page, chatId).row).toBeVisible();
    await expect(sidebarRow(page, chatId).unread).toHaveCount(0);
  } finally {
    await phoneContext.close();
  }
});

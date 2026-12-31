/**
 * The owner asks for a regular report in a Chat. The schedule shows in the
 * Session details of that Chat and in Settings, where the owner pauses it and
 * deletes it (openspec `scheduled-runs`).
 */
import type { Page } from "@playwright/test";

import { readyComposer } from "../../support/composer";
import { expect, test } from "../../support/fixtures";
import {
  SCHEDULE_CALL,
  SCHEDULE_PROMPT_MARKER,
} from "../../support/model-server-client";

const scheduleRows = (page: Page) =>
  page.getByRole("list", { name: "Schedules" }).getByRole("listitem");

async function openSessionDetails(page: Page) {
  const show = page.getByRole("button", { name: "Show session details" });

  if (await show.isVisible()) await show.click();
}

test("the owner finds, pauses, and deletes a schedule from a Chat", async ({
  page,
}) => {
  await page.goto("/");
  await (
    await readyComposer(page)
  ).fill(`Set up the ${SCHEDULE_PROMPT_MARKER} for me`);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log")).toContainText("past conversations", {
    timeout: 30_000,
  });

  const chatUrl = new URL(page.url()).pathname;

  await openSessionDetails(page);

  const inChat = scheduleRows(page);

  await expect(inChat).toHaveCount(1);
  await expect(
    inChat.getByText(SCHEDULE_CALL.title, { exact: true }),
  ).toBeVisible();
  await expect(inChat.getByText(SCHEDULE_CALL.cron)).toBeVisible();
  await expect(inChat.getByText(SCHEDULE_CALL.prompt)).toBeVisible();
  // Summer time in Madrid, whatever the zone of the browser is.
  await expect(inChat.getByText(/^Next/u)).toContainText(
    /\d{4}-06-15 04:30 GMT\+2/u,
  );

  await page.goto("/settings/schedules");

  // The account is shared, so select the schedule of this Chat.
  const inSettings = scheduleRows(page).filter({
    has: page.locator(`a[href="${chatUrl}"]`),
  });

  await expect(inSettings).toHaveCount(1);
  await inSettings
    .getByRole("button", { name: `Pause ${SCHEDULE_CALL.title}` })
    .click();
  await expect(inSettings.getByText("Paused")).toBeVisible();
  await expect(
    inSettings.getByRole("button", { name: `Resume ${SCHEDULE_CALL.title}` }),
  ).toBeVisible();

  await inSettings
    .getByRole("button", { name: `Delete ${SCHEDULE_CALL.title}` })
    .click();

  const dialog = page.getByRole("alertdialog");

  await dialog.getByRole("button", { name: "Delete" }).click();
  // The open dialog hides the list from roles, so wait for it to close.
  await expect(dialog).toBeHidden();
  await expect(inSettings).toHaveCount(0);

  await page.goto(chatUrl);
  await openSessionDetails(page);
  await expect(page.getByText("No schedules yet")).toBeVisible();
});

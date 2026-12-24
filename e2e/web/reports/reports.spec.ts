/**
 * A Run records a report through the `report` tool; the owner reads it in
 * Settings, opens its turn, and deletes it.
 */
import { readyComposer } from "../../support/composer";
import { expect, test } from "../../support/fixtures";
import {
  REPORT_DESCRIPTION,
  REPORT_PROMPT_MARKER,
} from "../../support/model-server-client";

test("the owner reads, follows, and deletes a report from a Run", async ({
  page,
}) => {
  await page.goto("/");
  await (
    await readyComposer(page)
  ).fill(`Run the ${REPORT_PROMPT_MARKER} fixture`);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log")).toContainText("past conversations", {
    timeout: 30_000,
  });

  const chatUrl = new URL(page.url()).pathname;

  await page.goto("/settings/reports");

  // The account is shared, so select the report of this Chat.
  const report = page
    .getByRole("list", { name: "Reports" })
    .getByRole("listitem")
    .filter({ has: page.locator(`a[href^="${chatUrl}"]`) });

  await expect(report).toHaveCount(1);
  // The markup in the description is text, not elements.
  await expect(report.getByText(REPORT_DESCRIPTION)).toBeVisible();
  await expect(report.getByRole("link")).toHaveCount(1);

  // Asserted on the link, since the Chat page may rewrite its own URL.
  await expect(report.getByRole("link")).toHaveAttribute(
    "href",
    new RegExp(`^${chatUrl}#msg-\\d+$`),
  );
  await report.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(chatUrl));

  await page.goto("/settings/reports");
  await report.getByRole("button", { name: "Details" }).click();
  await report.getByRole("button", { name: "Delete report" }).click();

  const dialog = page.getByRole("alertdialog");

  await dialog.getByRole("button", { name: "Delete" }).click();
  // The open dialog hides the list from roles, so wait for it to close.
  await expect(dialog).toBeHidden();
  await expect(report).toHaveCount(0);
});

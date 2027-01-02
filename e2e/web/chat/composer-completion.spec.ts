/**
 * Completion in the composer (openspec `composer-completion`): real keys in a
 * real browser, against the skills and the commands of the running API. The
 * stories of the composer cover each rule of the list.
 */

import type { Page } from "@playwright/test";

import { readyComposer } from "../../support/composer";
import { expect, test } from "../../support/fixtures";

/** The next message that the composer sends. */
function nextSend(page: Page) {
  return page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      /\/api\/v1\/chats\/[0-9a-f-]+\/messages$/.test(
        new URL(request.url()).pathname,
      ),
  );
}

/** The body of a send whose only part is `text`. */
function carrying(text: string) {
  return { message: { parts: [{ type: "text", text }] } };
}

test("completes a skill and a command, and sends the text of the draft", async ({
  page,
}) => {
  await page.goto("/");
  const composer = await readyComposer(page);

  await composer.pressSequentially("Use $mee");
  await expect(
    page.getByRole("option", { name: /^\$meeting-notes/ }),
  ).toBeVisible();
  await composer.press("Enter");
  await expect(composer).toHaveValue("Use $meeting-notes ");

  // The choice is one step of the browser's own undo history.
  await composer.press("ControlOrMeta+z");
  await expect(composer).toHaveValue("Use $mee");
  await composer.press("ControlOrMeta+Shift+z");
  await expect(composer).toHaveValue("Use $meeting-notes ");

  await composer.pressSequentially("for this call");
  const skillSend = nextSend(page);
  await composer.press("Enter");
  expect((await skillSend).postDataJSON()).toMatchObject(
    carrying("Use $meeting-notes for this call"),
  );
  await expect(
    page.getByRole("log").getByText("Mocked answer from the e2e model server."),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/, { timeout: 15_000 });

  await composer.pressSequentially("/ren");
  await expect(page.getByRole("option", { name: /^\/rename/ })).toBeVisible();
  await composer.press("Tab");
  await expect(composer).toHaveValue("/rename ");
  await expect(composer).toBeFocused();

  await composer.pressSequentially("Weekly call");
  const commandSend = nextSend(page);
  await composer.press("Enter");
  expect((await commandSend).postDataJSON()).toMatchObject(
    carrying("/rename Weekly call"),
  );
  await expect(page.getByText("Renamed to “Weekly call”")).toBeVisible();
});

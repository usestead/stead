/**
 * Subagents (openspec `subagents`): a Run delegates a task, the owner follows
 * the subagent from the Session details, and its final reply comes back.
 *
 * The Run of the subagent is held at the model server until the Run that
 * created it has ended, so the reply starts a new Run instead of joining one.
 */

import { randomUUID } from "node:crypto";
import { readyComposer } from "../../support/composer";
import { expect, test } from "../../support/fixtures";
import {
  CHAT_REPLIES,
  chatMessageHold,
  releaseHold,
  subagentTitle,
  taskPrompt,
  waitForHoldArrival,
} from "../../support/model-server-client";

test("a Run delegates a task and gets the result", async ({
  page,
  account: _account,
}) => {
  test.setTimeout(90_000);
  const token = randomUUID();
  const title = subagentTitle(token);
  const hold = chatMessageHold(token, 0);
  const log = page.getByRole("log");

  try {
    await page.goto("/");
    const composer = await readyComposer(page);
    await composer.fill(taskPrompt(token));
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u, {
      timeout: 15_000,
    });
    const chatUrl = page.url();

    await waitForHoldArrival(hold);
    await expect(
      log.getByText(`${CHAT_REPLIES.delegated} ${token}`, { exact: true }),
    ).toBeVisible();

    // The transcript leads to the subagent.
    await log.getByRole("button", { name: title }).click();
    await expect(log.getByRole("link", { name: title })).toBeVisible();

    // The Session details, open by default at this width, follow it. The
    // sidebar does not list it.
    const row = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: "Subagents" }) })
      .getByRole("link", { name: title });

    await expect(row).toContainText("Running");
    await expect(page.getByRole("link", { name: title })).toHaveCount(2);

    // Its page leads back.
    await row.click();
    await expect(page).not.toHaveURL(chatUrl);
    await expect(
      page.getByRole("link", { name: /^Subagent of / }),
    ).toBeVisible();
    await page.getByRole("link", { name: /^Subagent of / }).click();
    await expect(page).toHaveURL(chatUrl);

    // Both the state and the reply arrive without a reload.
    await releaseHold(hold);
    await expect(row).toContainText("Completed");
    await expect(
      log.getByText(`Final reply from ${title}`, { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/^Reply ready — Subtask/u)).toHaveCount(0);
  } finally {
    await releaseHold(hold).catch(() => undefined);
  }
});

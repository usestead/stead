/**
 * Chat links browser e2e (openspec `chat-links`, task 2.6): a pull request the
 * owner links through the API shows as a row in the Session details
 * Changes section. The suite configures no GitHub token, so the row has no
 * status and shows its short reference and its URL.
 */

import { readyComposer } from "../../support/composer";
import { expect, test } from "../../support/fixtures";
import { E2E_API_URL } from "../../support/model-server-client";

const ANSWER = "Mocked answer from the e2e model server.";
const PR_URL = "https://github.com/usestead/stead/pull/7";

test("a linked pull request shows in the Changes section", async ({
  page,
  account,
}) => {
  await page.goto("/");

  const input = await readyComposer(page);
  await input.fill("Chat links");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText(ANSWER)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/, { timeout: 15_000 });

  const chatId = new URL(page.url()).pathname.split("/").pop();

  if (!chatId) throw new Error(`Could not extract chat id from ${page.url()}`);

  const linked = await page.request.post(
    `${E2E_API_URL}/api/v1/chats/${chatId}/links`,
    {
      headers: { Authorization: `Bearer ${account.token}` },
      data: { url: PR_URL },
    },
  );

  expect(linked.status(), await linked.text()).toBe(201);

  // The section reads its links when it opens; a reload reads the new one.
  await page.reload();
  await expect(page.getByRole("log").getByText(ANSWER)).toBeVisible();

  const showDetails = page.getByRole("button", {
    name: "Show session details",
  });

  if (await showDetails.isVisible()) await showDetails.click();

  const row = page
    .getByRole("list", { name: "Linked pull requests" })
    .getByRole("link", {
      name: "Pull request usestead/stead#7, opens in a new tab",
    });

  await expect(row).toHaveAttribute("href", PR_URL);
  await expect(row).toHaveAttribute("rel", "noopener noreferrer");
  await expect(row.getByText("usestead/stead#7")).toBeVisible();
  await expect(row.getByText("github.com/usestead/stead/pull/7")).toBeVisible();
});

/**
 * The Telegram channel through the browser and a scripted Bot API: the owner
 * links an account in Settings, writes to the bot, gets the reply there, and
 * removes the link.
 */

import {
  TELEGRAM_BOT_USERNAME,
  TELEGRAM_URL,
} from "../../support/model-server-client";
import { expect, loginViaUi, test } from "../../support/fixtures";

// The one Chat of a new account is the one from Telegram.
test.use({ storageState: { cookies: [], origins: [] } });

const ANSWER = "Mocked answer from the e2e model server.";

test("an owner links Telegram, writes from there, and removes the link", async ({
  page,
  request,
  freshAccount,
}) => {
  // One bot serves every worker, so each run is another person in Telegram.
  const account = Date.now() * 10 + test.info().parallelIndex;

  const say = async (text: string) => {
    const sent = await request.post(`${TELEGRAM_URL}/control/messages`, {
      data: { account, text },
    });

    expect(sent.ok()).toBe(true);
  };

  const heard = async () => {
    const answer = await request.get(`${TELEGRAM_URL}/control/messages`, {
      params: { account },
    });

    // SAFETY: the fixture in `telegram-server.ts` answers a list of texts.
    return (await answer.json()) as Array<string>;
  };

  await page.goto("/login");
  await loginViaUi(page, freshAccount);
  await page.goto("/settings/telegram");
  await page.getByRole("button", { name: "Link Telegram" }).click();

  const href = await page
    .getByRole("button", { name: "Open Telegram" })
    .getAttribute("href");

  const link = new URL(href ?? "");
  expect(link.origin + link.pathname).toBe(
    `https://t.me/${TELEGRAM_BOT_USERNAME}`,
  );

  // The Start button in Telegram sends the code.
  await say(`/start ${link.searchParams.get("start")}`);
  await expect(page.getByText("Linked to @ann")).toBeVisible();
  await expect.poll(heard).toHaveLength(1);

  const question = `What changed today? ${account}`;
  await say(question);
  await expect
    .poll(heard, { timeout: 30_000 })
    .toEqual([expect.stringContaining("/unlink"), ANSWER]);

  // The Chat is an ordinary one in the web client.
  await page.goto("/");
  await page.getByText("E2E Generated Title").click();
  await expect(page.getByRole("log").getByText(question)).toBeVisible();
  await expect(page.getByRole("log").getByText(ANSWER)).toBeVisible();

  await page.goto("/settings/telegram");
  await page.getByRole("button", { name: "Remove link" }).click();
  await expect(
    page.getByRole("button", { name: "Link Telegram" }),
  ).toBeVisible();
  await say("Still there?");
  await say("/start");
  await page.waitForTimeout(2000);
  expect(await heard()).toHaveLength(2);
});

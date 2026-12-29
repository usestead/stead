import { expect, test, type Page } from "./fixtures";
import { readyComposer } from "./composer";
import { profileBundle as bundle } from "../../playwright.config";
import { escapeSqlLiteral, runSeedSql } from "./seed-sql";
import { seedMessages } from "../web/chat/seed-messages";

declare global {
  interface Window {
    takeProfile(): Record<string, number>;
  }
}

async function profileInteractions(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable");

  async function metrics() {
    const { metrics } = await session.send("Performance.getMetrics");

    return new Map(metrics.map(({ name, value }) => [name, value]));
  }

  return async (label: string, action: () => Promise<void>) => {
    // Sample the tail of each interaction, including deferred observer delivery.
    await page.waitForTimeout(600);
    await page.evaluate(() => window.takeProfile());
    const before = await metrics();
    await action();
    await page.waitForTimeout(400);
    const after = await metrics();
    const sample = await page.evaluate(() => window.takeProfile());

    for (const key of [
      "LayoutCount",
      "RecalcStyleCount",
      "LayoutDuration",
      "Nodes",
      "JSHeapUsedSize",
    ]) {
      const a = before.get(key);
      const b = after.get(key);

      if (a !== undefined && b !== undefined) sample[key] = b - a;
    }

    console.log(label, JSON.stringify(sample));

    return sample;
  };
}

test.use({
  storageState: { cookies: [], origins: [] },
  navigationTimeout: 120_000,
});

test("profile Chat and MCP inputs", async ({ page, freshAccount, baseURL }) => {
  test.setTimeout(240_000);

  if (!bundle || !baseURL)
    throw new Error("Missing local profile configuration");

  await page
    .context()
    .addCookies([
      { name: "stead_session", value: freshAccount.token, url: baseURL },
    ]);
  await page.addInitScript({ path: bundle });
  const measure = await profileInteractions(page);
  runSeedSql(
    `INSERT INTO chats(owner_user_id, title)
    SELECT '${escapeSqlLiteral(freshAccount.id)}', 'Sidebar ' || n FROM generate_series(1,24) n;`,
    freshAccount.id,
  );
  await page.goto("/");
  const input = await readyComposer(page);
  await expect(page.getByRole("link", { name: /Sidebar \d+/ })).toHaveCount(24);
  await input.fill("test draft");
  const log = page.getByRole("log");
  await measure("send", async () => {
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(
      log.getByText("Mocked answer from the e2e model server."),
    ).toBeVisible({ timeout: 60_000 });
  });
  await page.waitForURL("**/chat/*");
  const path = new URL(page.url()).pathname;
  const id = path.split("/").at(-1);

  if (!id) throw new Error("Expected a persisted Chat");

  seedMessages(id, 48, freshAccount.id);
  await page.reload();
  await readyComposer(page);
  await expect(log.getByText("seeded turn 48", { exact: true })).toBeVisible();
  await input.blur();
  await measure("focus", () => input.click());

  const typing = await measure("type", () =>
    input.pressSequentially("abcd", { delay: 70 }),
  );

  await expect(input).toHaveValue("abcd");
  // No renders is meaningful only if both instruments saw the input update.
  expect(typing.commits).toBeGreaterThan(0);
  expect(typing.ComposerMessageField).toBeGreaterThan(0);
  await measure("sidebar", () =>
    page.locator(`a[href="${path}"]`).first().hover(),
  );

  await page.goto("/settings/mcp-servers");
  const add = page.getByRole("button", { name: "Add a server" });
  await expect(add).toBeVisible();
  await measure("open", () => add.click());
  const dialog = page.getByRole("dialog");
  const name = dialog.getByLabel("Name", { exact: true });
  await measure("name", async () => {
    await name.click();
    await name.pressSequentially("abcd", { delay: 70 });
  });
  await name.press("Enter");
  await expect(name).toHaveValue("abcd");
  await expect(
    dialog.getByRole("button", { name: "Add", exact: true }),
  ).toBeDisabled();
});

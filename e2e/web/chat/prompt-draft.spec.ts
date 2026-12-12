import { readyComposer } from "../../support/composer";
import { expect, test } from "../../support/fixtures";

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

test("restores mobile prompt drafts across reload and Chat navigation", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const composer = await readyComposer(page);
  await expect(composer).not.toBeFocused();
  await composer.fill("First prompt from the mobile composer");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(await readyComposer(page)).toHaveValue(
    "First prompt from the mobile composer",
  );

  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page).toHaveURL(/\/chat\/[a-f0-9-]+$/);
  const chatUrl = page.url();
  await expect(composer).toHaveValue("");
  await composer.fill("Draft for this Chat");

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(await readyComposer(page)).toHaveValue("");
  await composer.fill("A different New Chat draft");

  await page.goto(chatUrl, { waitUntil: "domcontentloaded" });
  await expect(await readyComposer(page)).toHaveValue("Draft for this Chat");
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(await readyComposer(page)).toHaveValue(
    "A different New Chat draft",
  );
});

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

test("refuses to submit a draft if its owner differs from the current session", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const composer = await readyComposer(page);
  const messageRoute = "**/api/v1/chats/*/messages";
  const ownerHeader = "x-stead-expected-owner";

  await page.route(messageRoute, async (route) => {
    if (route.request().method() !== "POST") return route.continue();

    const headers = route.request().headers();

    expect(headers[ownerHeader]).toBeTruthy();
    headers[ownerHeader] = "00000000-0000-4000-8000-000000000001";

    return route.continue({ headers });
  });
  await composer.fill("Keep this in the original owner's browser draft");

  const rejected = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/messages"),
  );

  await page.getByRole("button", { name: "Send message" }).click();
  expect((await rejected).status()).toBe(409);
  await expect(composer).toHaveValue(
    "Keep this in the original owner's browser draft",
  );
  await expect(page.getByText(/signed-in account changed/)).toBeVisible();
});

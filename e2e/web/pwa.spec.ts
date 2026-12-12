import { test, expect } from "@playwright/test";

test("serves installation metadata and icons before sign-in", async ({
  page,
}) => {
  await page.goto("/login");

  const manifestUrl = await page
    .locator('link[rel="manifest"]')
    .getAttribute("href");

  const touchIcon = page.locator('link[rel="apple-touch-icon"]');
  await expect(touchIcon).toHaveAttribute("sizes", "180x180");

  const response = await page.request.get(manifestUrl ?? "/missing-manifest", {
    maxRedirects: 0,
  });

  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toContain(
    "application/manifest+json",
  );
  expect(await response.json()).toMatchObject({
    id: "/",
    name: "Stead",
    display: "standalone",
    scope: "/",
    start_url: "/",
    icons: [
      { src: "/icons/stead-192.png", sizes: "192x192" },
      { src: "/icons/stead-512.png", sizes: "512x512" },
    ],
  });

  const iconUrls = [
    "/icons/stead-192.png",
    "/icons/stead-512.png",
    await touchIcon.getAttribute("href"),
  ];

  for (const url of iconUrls) {
    const icon = await page.request.get(url ?? "/missing-icon", {
      maxRedirects: 0,
    });

    expect(icon.ok()).toBe(true);
    expect(icon.headers()["content-type"]).toContain("image/png");
  }
});

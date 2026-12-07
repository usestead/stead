import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_API_URL } from "./model-server-client";

// Same literal as TEST_PASSWORD in apps/api/src/testing/test-password.ts; e2e cannot import from apps/api.
const password = "violet-quartz-harbor-2718"; // gitleaks:allow

export type TestAccount = {
  id: string;
  email: string;
  name: string;
  password: string;
  token: string;
};

export function uniqueEmail(label: string, parallelIndex: number): string {
  return `e2e-${label}-${Date.now()}-${parallelIndex}-${Math.random().toString(36).slice(2)}@example.com`;
}

export async function registerAccount(
  request: APIRequestContext,
  label: string,
  parallelIndex: number,
): Promise<TestAccount> {
  const email = uniqueEmail(label, parallelIndex);
  const name = `E2E ${label}`;

  const response = await request.post(`${E2E_API_URL}/auth/v1/register`, {
    data: { email, name, password },
  });

  if (!response.ok()) {
    throw new Error(
      `Failed to register ${email}: ${response.status()} ${await response.text()}`,
    );
  }

  // SAFETY: this is the register endpoint's own documented response shape;
  // both fields used below are checked for presence before use.
  const body = (await response.json()) as {
    token?: string;
    user?: { id?: string };
  };

  if (!body.token) {
    throw new Error(`Register response for ${email} did not include a token`);
  }

  if (!body.user?.id) {
    throw new Error(`Register response for ${email} did not include a user id`);
  }

  return { id: body.user.id, email, name, password, token: body.token };
}

export async function loginViaUi(
  page: Page,
  account: Pick<TestAccount, "email" | "password">,
): Promise<void> {
  await page.getByLabel(/email/i).fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);

  const loginResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/auth/v1/login") &&
      response.request().method() === "POST",
  );

  await page.getByRole("button", { name: /^sign in$/i }).click();

  const response = await loginResponse;
  expect(response.status()).toBe(200);
}

export async function expectProtectedShell(page: Page, account: TestAccount) {
  await expect(
    page.getByPlaceholder(/describe a task or ask a question/i),
  ).toBeVisible({ timeout: 15_000 });
  // The main rail starts icon-collapsed, so the email text is clipped from
  // view; the user-menu trigger still exposes it as its accessible name.
  await expect(page.getByRole("button", { name: account.email })).toBeVisible();
}

export async function revokeAllSessions(
  request: APIRequestContext,
  account: TestAccount,
): Promise<void> {
  const response = await request.delete(`${E2E_API_URL}/auth/v1/sessions`, {
    headers: {
      Authorization: `Bearer ${account.token}`,
    },
    params: {
      scope: "all",
    },
  });

  if (!response.ok()) {
    throw new Error(
      `Failed to revoke sessions for ${account.email}: ${response.status()} ${await response.text()}`,
    );
  }
}

export async function expectLoginPage(page: Page) {
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.getByLabel(/email/i)).toBeVisible();
}

/**
 * Settings > MCP servers browser e2e (openspec `add-owner-mcp-oauth`, task
 * 5.3, L23): the login notice in a reply leads to Settings, and Settings
 * shows and removes the owner's rows.
 *
 * The rows are seeded, so no server is contacted: a login needs an
 * authorization server on public HTTPS, which this stack does not have. The
 * connect, call, and disconnect flow runs in
 * apps/api/src/runs/owner-declared-servers.integration.test.ts. The seeded
 * payload opens with no Credential key, so the login reads "Key missing" and
 * its disconnect sends no revocation.
 */

import type { Locator, Page } from "@playwright/test";

import { readyComposer } from "../../support/composer";
import { expect, loginViaUi, test } from "../../support/fixtures";
import { escapeSqlLiteral, runSeedSql } from "../../support/seed-sql";

const ANSWER = "Mocked answer from the e2e model server.";
const RESOURCE = "https://mcp.example/mcp";
const ISSUER = "https://auth.example";

/** Two declarations that share one login, and a Workspace that uses it. */
function seedOwnerRows(ownerUserId: string): void {
  const owner = `'${escapeSqlLiteral(ownerUserId)}'`;
  const key = `'${RESOURCE}', '${ISSUER}'`;

  runSeedSql(
    `INSERT INTO mcp_owner_servers (owner_user_id, name, url, auth_mode, resource, issuer)
     VALUES (${owner}, 'docs', '${RESOURCE}', 'oauth', ${key}),
            (${owner}, 'wiki', '${RESOURCE}', 'oauth', ${key});
     INSERT INTO stored_credentials
       (owner_user_id, service, kind, key_id, payload_format, payload, resource, issuer, grant_generation)
     VALUES (${owner}, 'mcp', 'oauth', 'e2e-absent-key', 1, '\\x00', ${key}, 1);
     INSERT INTO mcp_grant_bindings
       (owner_user_id, machine, root_path, server_name, resource, issuer, definition_digest, digest_key_id)
     VALUES (${owner}, 'devl', '/srv/work', 'handbook', ${key}, 'd', 'k');`,
    ownerUserId,
  );
}

/** Adds the notice to the stored reply, as a Run stores it for a declared server. */
function seedNotice(chatId: string, ownerUserId: string): void {
  runSeedSql(
    `UPDATE messages
     SET parts = (parts::jsonb || '[{"type": "data-mcp-login-card", "data": {"serverName": "docs", "action": "settings"}}]')::json
     WHERE chat_id = '${escapeSqlLiteral(chatId)}'::uuid AND role = 'assistant';`,
    ownerUserId,
  );
}

async function startChat(page: Page): Promise<string> {
  const input = await readyComposer(page);
  await input.fill("Which documents changed?");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText(ANSWER)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/, { timeout: 15_000 });

  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

const row = (list: Locator, name: string) =>
  list.getByRole("listitem", { name, exact: true });

async function confirmRemoval(page: Page, verb: string): Promise<void> {
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: verb, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.use({ storageState: { cookies: [], origins: [] } });

test("the login notice opens Settings, where the owner manages servers, logins, and Workspace access", async ({
  page,
  freshAccount,
}) => {
  await page.goto("/login");
  await loginViaUi(page, freshAccount);

  const chatId = await startChat(page);
  seedOwnerRows(freshAccount.id);
  seedNotice(chatId, freshAccount.id);
  await page.reload();

  await page
    .getByRole("log")
    .getByRole("link", { name: "Connect in Settings" })
    .click();
  await expect(page).toHaveURL(/\/settings\/mcp-servers$/);

  const servers = page.getByRole("list", { name: "Your servers" });
  const logins = page.getByRole("list", { name: "Logins" });
  const access = page.getByRole("list", { name: "Workspace access" });

  await expect(row(servers, "docs")).toContainText("Needs login");
  await expect(row(servers, "wiki")).toContainText("Needs login");
  await expect(row(logins, RESOURCE)).toContainText("Key missing");
  await expect(row(access, "handbook")).toContainText("/srv/work on devl");

  // One disconnect ends the login of both servers and of the Workspace.
  await page.getByRole("button", { name: `Disconnect ${RESOURCE}` }).click();
  await confirmRemoval(page, "Disconnect");
  await expect(row(servers, "docs")).toContainText("Not stored");
  await expect(row(servers, "wiki")).toContainText("Not stored");
  await expect(logins).toBeHidden();
  await expect(access).toBeHidden();

  await page.getByRole("button", { name: "Delete wiki" }).click();
  await confirmRemoval(page, "Delete");
  await expect(row(servers, "wiki")).toBeHidden();
  await expect(row(servers, "docs")).toBeVisible();

  await page.getByRole("button", { name: "Add a server" }).click();
  const form = page.getByRole("dialog", { name: "Add a server" });
  await form.getByLabel("Name").fill("tasks");
  await form.getByLabel("Address").fill("https://tasks.example/mcp");
  await form.getByRole("combobox").click();
  await page.getByRole("option", { name: "None" }).click();
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(row(servers, "tasks")).toContainText(
    "https://tasks.example/mcp",
  );
});

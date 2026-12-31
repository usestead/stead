/**
 * A large tool result over the real API: the history carries a label, and the
 * full result loads when the owner opens the row.
 */

import { randomUUID } from "node:crypto";

import { readyComposer } from "../../support/composer";
import { expect, test } from "../../support/fixtures";
import { E2E_API_URL } from "../../support/model-server-client";
import { escapeSqlLiteral, runSeedSql } from "../../support/seed-sql";

const ANSWER = "Mocked answer from the e2e model server.";
const LAST_LINE = "seeded output line 1000";

/** One settled turn whose reply ran a command with a long output. */
function seedCommandTurn(chatId: string, ownerUserId: string) {
  const questionId = randomUUID();
  const runId = randomUUID();

  const stdout = Array.from(
    { length: 1000 },
    (_, line) => `seeded output line ${line + 1}`,
  ).join("\n");

  const parts = JSON.stringify([
    {
      type: "tool-bash",
      toolCallId: "call_0",
      state: "output-available",
      classification: "execute_code",
      input: { command: "pnpm run seeded-command" },
      output: { status: "success", exitCode: 0, stdout, stderr: "" },
    },
    { type: "text", text: "The seeded command finished." },
  ]);

  const usage = JSON.stringify({ runId, status: "completed" });
  const chat = `'${escapeSqlLiteral(chatId)}'::uuid`;

  runSeedSql(
    `WITH last AS (SELECT MAX(seq) AS seq FROM messages WHERE chat_id = ${chat}),
    question AS (
      INSERT INTO messages (id, chat_id, seq, role, sender_user_id, parts)
      SELECT '${questionId}'::uuid, ${chat}, last.seq + 1, 'user',
             '${escapeSqlLiteral(ownerUserId)}',
             '[{"type":"text","text":"Run the seeded command"}]'::json
      FROM last
      RETURNING id
    )
    INSERT INTO messages (chat_id, seq, role, parts, usage, in_reply_to)
    SELECT ${chat}, last.seq + 2, 'assistant',
           '${escapeSqlLiteral(parts)}'::json, '${usage}'::jsonb, question.id
    FROM last CROSS JOIN question;`,
    ownerUserId,
  );
}

test("a large tool result loads when its row opens", async ({
  page,
  account,
}) => {
  await page.goto("/");
  await (await readyComposer(page)).fill("Start a chat");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("log").getByText(ANSWER)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/u);
  const chatId = new URL(page.url()).pathname.split("/").at(-1) ?? "";

  seedCommandTurn(chatId, account.id);

  // Read apart from the page: a reload can drop a captured response's body.
  const history = await page.request.get(
    `${E2E_API_URL}/api/v1/chats/${chatId}/messages`,
    { headers: { Authorization: `Bearer ${account.token}` } },
  );

  expect(history.status()).toBe(200);
  const listed = await history.text();
  expect(listed).toContain("The seeded command finished.");
  expect(listed).not.toContain(LAST_LINE);

  await page.reload();

  const log = page.getByRole("log");
  await expect(log.getByText("The seeded command finished.")).toBeVisible();

  const body = page.waitForResponse((response) =>
    response.url().includes("/tool-calls/call_0"),
  );

  await log.getByRole("button", { name: /seeded-command/u }).click();
  expect((await body).status()).toBe(200);
  await expect(log.getByText(LAST_LINE)).toBeAttached();
});

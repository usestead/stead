/**
 * Chat-to-Chat messages (openspec `chat-to-chat-messaging`, tasks 3.3 and 4.7):
 * the Run of one Chat writes to another Chat of the owner, whose Run acts on the
 * message and writes back.
 *
 * Each Run that a message starts is held at the model server. The test releases
 * it only after the Run that wrote the message ended. A write back to a Chat with
 * a live Run would join that Run and start none.
 *
 * `runs.maxWritesPerChain` is 4 in the E2E configuration. Each accepted write
 * and each final reply that Stead sends takes one place of the chain. A message
 * that Stead refuses or drops takes none. Only a first message that started a Run
 * earns a final reply: a message that joined a Run and a write back earn none.
 */

import { randomUUID } from "node:crypto";
import type { APIResponse, Locator, Page } from "@playwright/test";
import { readyComposer } from "../../support/composer";
import { expect, test, type TestAccount } from "../../support/fixtures";
import {
  CHAT_REPLIES,
  chatLocator,
  chatMessageBody,
  chatMessageHold,
  chatSendPrompt,
  E2E_API_URL,
  releaseHold,
  waitForHoldArrival,
} from "../../support/model-server-client";

type TestChat = { id: string; title: string };

type History = {
  messages: Array<{ host: boolean }>;
  latestRun: { status: string } | null;
  droppedMessages: Array<{
    kind: string;
    reason: string;
    recipientChatId: string;
  }>;
};

type Deliveries = { items: Array<unknown> };

async function readChat(
  page: Page,
  account: TestAccount,
  path: string,
): Promise<APIResponse> {
  const response = await page.request.get(
    `${E2E_API_URL}/api/v1/chats/${path}`,
    { headers: { Authorization: `Bearer ${account.token}` } },
  );

  if (!response.ok()) {
    throw new Error(
      `GET ${path} returned ${response.status()}: ${await response.text()}`,
    );
  }

  return response;
}

async function readHistory(
  page: Page,
  account: TestAccount,
  { id }: TestChat,
): Promise<History> {
  // SAFETY: this successful response is the owned history endpoint's JSON contract.
  return (await (
    await readChat(page, account, `${id}/messages`)
  ).json()) as History;
}

async function readPending(
  page: Page,
  account: TestAccount,
  { id }: TestChat,
): Promise<Deliveries> {
  // SAFETY: this successful response is the owned deliveries endpoint's JSON contract.
  return (await (
    await readChat(page, account, `${id}/deliveries`)
  ).json()) as Deliveries;
}

/** How many Runs a message started in the Chat, and how its last Run stands. */
async function expectSettled(
  page: Page,
  account: TestAccount,
  chat: TestChat,
  messagesReceived: number,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const { messages, latestRun } = await readHistory(page, account, chat);

        return {
          messagesReceived: messages.filter(({ host }) => host).length,
          latestRun: latestRun?.status,
        };
      },
      { message: `the last Run of ${chat.title}`, timeout: 30_000 },
    )
    .toEqual({ messagesReceived, latestRun: "completed" });
}

/** An idle Chat with a title of its own, in which the owner sent a message. */
async function startChat(
  page: Page,
  account: TestAccount,
  title: string,
): Promise<TestChat> {
  await page.goto("/");
  const composer = await readyComposer(page);
  await composer.fill("Hello");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u, { timeout: 15_000 });
  const id = new URL(page.url()).pathname.split("/").at(-1);

  if (!id) throw new Error(`Could not extract a Chat id from ${page.url()}`);

  const chat = { id, title };
  await expectSettled(page, account, chat, 0);

  const renamed = await page.request.patch(
    `${E2E_API_URL}/api/v1/chats/${id}`,
    {
      headers: { Authorization: `Bearer ${account.token}` },
      data: { title },
    },
  );

  expect(renamed.status(), await renamed.text()).toBe(200);

  return chat;
}

/** Two idle Chats, and the owner prompt in Chat A that starts the exchange. */
async function startExchange(
  page: Page,
  account: TestAccount,
  { token, ...script }: { token: string; rounds: number; writes?: number },
): Promise<{ a: TestChat; b: TestChat }> {
  const suffix = token.slice(0, 8);
  const b = await startChat(page, account, `Recipient ${suffix}`);
  const a = await startChat(page, account, `Requester ${suffix}`);

  await page.goto(`/chat/${a.id}`);
  const composer = await readyComposer(page);
  await composer.fill(chatSendPrompt(b.id, token, script));
  await page.getByRole("button", { name: "Send message" }).click();

  return { a, b };
}

const transcript = (page: Page) => page.getByRole("log");

const writeRows = (page: Page) =>
  transcript(page)
    .getByRole("button")
    .filter({ hasText: /\bwrite, /u });

/** Opens a tool row and returns the row with its panel. */
async function openRow(row: Locator): Promise<Locator> {
  await row.click();

  return row.locator("..");
}

test("a Run writes to another Chat, which writes back", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  const token = randomUUID();
  const log = transcript(page);

  try {
    // The chain: A to B is 1, and B to A is 2.
    const { a, b } = await startExchange(page, account, { token, rounds: 1 });

    await waitForHoldArrival(chatMessageHold(token, 1));
    await expectSettled(page, account, a, 0);
    await releaseHold(chatMessageHold(token, 1));

    await waitForHoldArrival(chatMessageHold(token, 0));
    await expectSettled(page, account, b, 1);

    // The open transcript of A shows the message without a reload.
    await expect(
      log.getByText(`Message from ${b.title}`, { exact: true }),
    ).toBeVisible();
    await releaseHold(chatMessageHold(token, 0));

    // The message of B was a write back, so the Run of A that answered it owes
    // no final reply, although it wrote nothing.
    await expectSettled(page, account, a, 1);

    await page.reload();
    await expect(
      log.getByText(`Message from ${b.title}`, { exact: true }),
    ).toBeVisible();
    await expect(
      log.getByText(`${CHAT_REPLIES.answered} ${token}`, { exact: true }),
    ).toBeVisible();
    await expect(writeRows(page)).toHaveCount(1);
    await expect(writeRows(page)).toContainText(chatLocator(b.id));
    await expect(writeRows(page)).toContainText("Completed");

    const sent = await openRow(writeRows(page));
    await expect(sent.getByLabel("Message", { exact: true })).toHaveText(
      chatMessageBody(token, 1),
    );
    await expect(sent.getByText("Sent, and it started a Run")).toBeVisible();

    await page.goto(`/chat/${b.id}`);
    await expect(
      log.getByText(`Message from ${a.title}`, { exact: true }),
    ).toBeVisible();
    await log
      .getByRole("button", { name: `Message text from ${a.title}` })
      .click();
    await expect(
      log.getByRole("group", { name: "Message text", exact: true }),
    ).toHaveText(chatMessageBody(token, 1));

    // A guard only: nothing here waits for the reply job of the Run of A.
    // `chat-write-tool.integration.test.ts` and `chat-reply.integration.test.ts`
    // prove that no reply goes back.
    await expect(log.getByText(/^Final reply from/u)).toHaveCount(0);
    await expectSettled(page, account, b, 1);
  } finally {
    for (const rounds of [1, 0]) {
      await releaseHold(chatMessageHold(token, rounds)).catch(() => undefined);
    }
  }
});

test("the write chain limit stops an exchange", async ({ page, account }) => {
  test.setTimeout(120_000);
  const token = randomUUID();
  const log = transcript(page);
  const hold = chatMessageHold(token, 0);

  try {
    // The Run of A writes five times. The first four take places 1 to 4: the
    // first starts a Run in B, which is held, and the others join it. Stead
    // refuses the fifth. The Run of B ends without a write, so it owes a final
    // reply for the first message, which Stead drops at the same limit.
    const { a, b } = await startExchange(page, account, {
      token,
      rounds: 0,
      writes: 5,
    });

    await waitForHoldArrival(hold);
    await expectSettled(page, account, a, 0);
    await releaseHold(hold);

    // One host message started the Run of B, and one holds the three that joined.
    await expectSettled(page, account, b, 2);
    await expect
      .poll(async () => (await readHistory(page, account, b)).droppedMessages, {
        message: `the dropped reply of ${b.title}`,
        timeout: 30_000,
      })
      .toEqual([
        expect.objectContaining({
          kind: "relay",
          reason: "write_chain_limit",
          recipientChatId: a.id,
        }),
      ]);

    await expectSettled(page, account, a, 0);

    for (const chat of [a, b]) {
      expect((await readPending(page, account, chat)).items).toEqual([]);
    }

    await page.reload();
    // The script gives this reply only for a `rate_limited` result.
    await expect(
      log.getByText(`${CHAT_REPLIES.refused} ${token}`, { exact: true }),
    ).toBeVisible();
    // Five tool calls of one reply are shown as one collapsed group.
    await log
      .getByRole("button", { name: "Worked through 5 steps, 1 failed" })
      .click();
    await expect(writeRows(page)).toHaveCount(5);

    for (const index of [0, 1, 2, 3]) {
      await expect(writeRows(page).nth(index)).toContainText("Completed");
    }

    await expect(writeRows(page).nth(4)).toContainText("Error");

    const refused = await openRow(writeRows(page).nth(4));
    await expect(refused.getByLabel("Error", { exact: true })).toContainText(
      "The limit of 4 Chat-to-Chat messages for this chain of work is reached.",
    );
    await expect(log.getByText(/^Final reply from/u)).toHaveCount(0);

    await page.goto(`/chat/${b.id}`);
    await expect(
      log.getByText(`Message from ${a.title}`, { exact: true }),
    ).toHaveCount(4);
    await expect(
      log.getByText(
        `The final reply did not go to ${a.title}: the write chain reached its limit.`,
        { exact: true },
      ),
    ).toBeVisible();
  } finally {
    await releaseHold(hold).catch(() => undefined);
  }
});

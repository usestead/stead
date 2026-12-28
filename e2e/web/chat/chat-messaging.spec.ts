/**
 * Chat-to-Chat messages (openspec `chat-to-chat-messaging`, tasks 3.3 and 4.7):
 * the Run of one Chat writes to another Chat of the owner, whose Run acts on the
 * message and writes back.
 *
 * Each Run that a message starts is held at the model server. The test releases
 * it only after the Run that wrote the message ended. A write to a Chat with a
 * live Run would join that Run, and such a message earns no final reply.
 *
 * `runs.maxWritesPerChain` is 4 in the E2E configuration. Each accepted write
 * and each final reply that Stead sends takes one place of the chain. A message
 * that Stead refuses or drops takes none, and a Run that wrote back sends no
 * final reply.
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
  { token, rounds }: { token: string; rounds: number },
): Promise<{ a: TestChat; b: TestChat }> {
  const suffix = token.slice(0, 8);
  const b = await startChat(page, account, `Recipient ${suffix}`);
  const a = await startChat(page, account, `Requester ${suffix}`);

  await page.goto(`/chat/${a.id}`);
  const composer = await readyComposer(page);
  await composer.fill(chatSendPrompt(b.id, token, rounds));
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
    // The chain: A to B is 1, B to A is 2, and the final reply of A to B is 3.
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

    // The Run of A that answered the message wrote nothing back, so its final
    // reply goes to B and starts a Run there.
    await expectSettled(page, account, b, 2);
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

    await expect(
      log.getByText(`Final reply from ${a.title}`, { exact: true }),
    ).toBeVisible();
    await log
      .getByRole("button", { name: `Reply text from ${a.title}` })
      .click();
    await expect(
      log.getByRole("group", { name: "Reply text", exact: true }),
    ).toHaveText(`${CHAT_REPLIES.answered} ${token}`);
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
  // The script asks for more writes than the chain takes.
  const heldRounds = [9, 8, 7, 6] as const;

  try {
    // The chain: A to B is 1, B to A is 2, A to B is 3, and B to A is 4. The
    // third Run of A then writes, and Stead refuses it. That Run wrote nothing
    // back, so it owes a final reply, which Stead drops at the same limit.
    const { a, b } = await startExchange(page, account, {
      token,
      rounds: heldRounds[0],
    });

    for (const [writes, rounds] of heldRounds.entries()) {
      await waitForHoldArrival(chatMessageHold(token, rounds));
      // The Run that wrote the held message. The Chats take turns, A first.
      await expectSettled(
        page,
        account,
        writes % 2 === 0 ? a : b,
        Math.ceil(writes / 2),
      );
      await releaseHold(chatMessageHold(token, rounds));
    }

    await expect
      .poll(async () => (await readHistory(page, account, a)).droppedMessages, {
        message: `the dropped reply of ${a.title}`,
        timeout: 30_000,
      })
      .toEqual([
        expect.objectContaining({
          kind: "relay",
          reason: "write_chain_limit",
          recipientChatId: b.id,
        }),
      ]);

    for (const chat of [a, b]) {
      await expectSettled(page, account, chat, 2);
      expect((await readPending(page, account, chat)).items).toEqual([]);
    }

    await page.reload();
    await expect(
      log.getByText(`Message from ${b.title}`, { exact: true }),
    ).toHaveCount(2);
    await expect(
      log.getByText(
        `The final reply did not go to ${b.title}: the write chain reached its limit.`,
        { exact: true },
      ),
    ).toBeVisible();

    // The script gives this reply only for a `rate_limited` result.
    await expect(
      log.getByText(`${CHAT_REPLIES.refused} ${token}`, { exact: true }),
    ).toBeVisible();
    await expect(writeRows(page)).toHaveCount(3);
    await expect(writeRows(page).nth(0)).toContainText("Completed");
    await expect(writeRows(page).nth(1)).toContainText("Completed");
    await expect(writeRows(page).nth(2)).toContainText("Error");

    const refused = await openRow(writeRows(page).nth(2));
    await expect(refused.getByLabel("Error", { exact: true })).toContainText(
      "The limit of 4 Chat-to-Chat messages for this chain of work is reached.",
    );

    await page.goto(`/chat/${b.id}`);
    await expect(
      log.getByText(`Message from ${a.title}`, { exact: true }),
    ).toHaveCount(2);
    await expect(log.getByText(/^Final reply from/u)).toHaveCount(0);
  } finally {
    for (const rounds of heldRounds) {
      await releaseHold(chatMessageHold(token, rounds)).catch(() => undefined);
    }
  }
});

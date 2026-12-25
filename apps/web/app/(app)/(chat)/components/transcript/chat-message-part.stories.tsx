import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, waitFor, within } from "storybook/test";

import type { ChatMessagePayload } from "@/lib/services/chat/chat-message-notice";
import {
  chatMessageItem,
  failureItem,
  relayItem,
  withPayload,
} from "@/lib/services/chat/context-part-fixtures";
import { chatQueryKeys } from "@/lib/services/chat/queries";
import { applyLiveMessage } from "@/lib/services/live/apply-live-message";
import { jsonResponse } from "@/lib/test-support/fetch-responses";
import { HostNoticePart } from "./job-notice-part";

const { payload } = chatMessageItem.data;

/** The stored item with some payload fields replaced or added. */
function itemWith(
  change: Partial<Extract<ChatMessagePayload, { kind: "written" }>>,
) {
  return {
    ...chatMessageItem,
    data: { ...chatMessageItem.data, payload: { ...payload, ...change } },
  };
}

/** Answers the read of the sender Chat: its card, or 404 once it is deleted. */
function answerSenderChat(card: { title: string } | null) {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    card === null
      ? jsonResponse({ message: "Chat not found" }, 404)
      : jsonResponse({ id: payload.senderChatId, ...card });

  return () => {
    globalThis.fetch = originalFetch;
  };
}

const meta = {
  component: HostNoticePart,
  tags: ["autodocs"],
  args: { part: chatMessageItem },
  parameters: { layout: "padded" },
  beforeEach: () => answerSenderChat({ title: payload.title }),
} satisfies Meta<typeof HostNoticePart>;

export default meta;

type Story = StoryObj<typeof meta>;

const SENDER_PATH = `/chat/${payload.senderChatId}`;

/**
 * The notice names the Chat that sent the message and links to it. The body
 * stays closed until the owner opens it, and the text the model reads never
 * shows.
 *
 * @summary the owner reads a request in the recipient Chat
 */
export const Written: Story = {
  play: async ({ canvas, userEvent }) => {
    const link = await canvas.findByRole("link", { name: "Release planning" });
    await expect(link).toHaveAttribute("href", SENDER_PATH);
    await expect(canvas.queryByText(/two weakest entries/)).toBeNull();

    const trigger = canvas.getByRole("button", {
      name: "Message text from Release planning",
    });

    await userEvent.click(trigger);
    await expect(canvas.getByText(/two weakest entries/)).toBeVisible();
    await expect(canvas.queryByText(/model-facing text/)).toBeNull();
    await expect(canvas.queryByText(/Only the start is shown/)).toBeNull();

    await userEvent.click(trigger);
    await expect(canvas.queryByText(/two weakest entries/)).toBeNull();
  },
};

const MARKUP_BODY = [
  "<img src=x onerror=alert(1)>",
  "**bold** and [a link](https://example.com)",
  "# A heading",
].join("\n");

/**
 * Another Chat's model wrote the title and the body. Both show every character
 * of their HTML and Markdown, and neither makes an element or a link.
 *
 * @summary markup in a body or a title stays text
 */
export const MarkupStaysText: Story = {
  args: { part: itemWith({ title: "<b>Plan</b>", body: MARKUP_BODY }) },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const link = await canvas.findByRole("link", { name: "<b>Plan</b>" });

    await userEvent.click(canvas.getByRole("button"));

    const body = canvas.getByRole("group", { name: "Message text" });
    await expect(body).toBeVisible();
    await expect(body.textContent).toBe(MARKUP_BODY);
    await expect(
      canvasElement.querySelectorAll("img, b, strong, h1, script"),
    ).toHaveLength(0);
    await expect(canvas.getAllByRole("link")).toEqual([link]);
  },
};

/**
 * The owner deleted the sender Chat. The stored title stays, as plain text,
 * and the body still opens.
 *
 * @summary a deleted sender Chat has a title and no link
 */
export const SenderDeleted: Story = {
  beforeEach: () => answerSenderChat(null),
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText(/^Message from/)).toHaveTextContent(
      "Message from Release planning",
    );
    await userEvent.click(canvas.getByRole("button"));
    await expect(canvas.getByText(/two weakest entries/)).toBeVisible();
    await expect(canvas.queryByRole("link")).toBeNull();
  },
};

let deleteSenderChat!: () => void;
let clientWithSender: QueryClient;

/**
 * The owner opened the sender Chat before, and it is deleted now. The next
 * read finds that out, and the link becomes plain text.
 *
 * @summary the link leaves when the sender Chat is gone
 */
export const SenderDeletedAfterARead: Story = {
  beforeEach: () => {
    // The cached card is stale at once, so the notice reads the Chat again.
    clientWithSender = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    clientWithSender.setQueryData(chatQueryKeys.detail(payload.senderChatId), {
      id: payload.senderChatId,
      title: payload.title,
    });

    const originalFetch = globalThis.fetch;

    globalThis.fetch = () =>
      new Promise((resolve) => {
        deleteSenderChat = () =>
          resolve(jsonResponse({ message: "Chat not found" }, 404));
      });

    return () => {
      globalThis.fetch = originalFetch;
    };
  },
  render: (args) => (
    <QueryClientProvider client={clientWithSender}>
      <HostNoticePart {...args} />
    </QueryClientProvider>
  ),
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("link", { name: "Release planning" }),
    ).toBeVisible();

    deleteSenderChat();

    await waitFor(() => expect(canvas.queryByRole("link")).toBeNull());
    await expect(canvas.getByText(/^Message from/)).toHaveTextContent(
      "Message from Release planning",
    );
  },
};

/**
 * The owner deletes the sender Chat in another tab while this transcript is
 * open. The link becomes plain text at once.
 *
 * @summary the link leaves when another tab deletes the sender Chat
 */
export const SenderDeletedInAnotherTab: Story = {
  ...SenderDeletedAfterARead,
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("link", { name: "Release planning" }),
    ).toBeVisible();

    applyLiveMessage(clientWithSender, {
      type: "chat.deleted",
      chatId: payload.senderChatId,
    });

    await waitFor(() => expect(canvas.queryByRole("link")).toBeNull());
    await expect(canvas.getByText(/^Message from/)).toHaveTextContent(
      "Message from Release planning",
    );
  },
};

/**
 * The notice keeps the title that the sender Chat had when it sent the
 * message, and the link still opens that Chat.
 *
 * @summary a renamed sender Chat keeps its stored title and its link
 */
export const SenderRenamed: Story = {
  beforeEach: () => answerSenderChat({ title: "Launch planning" }),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("link", { name: "Release planning" }),
    ).toHaveAttribute("href", SENDER_PATH);
    await expect(canvas.queryByText(/Launch planning/)).toBeNull();
  },
};

/**
 * A Chat that had no title yet shows a placeholder.
 *
 * @summary a sender Chat without a title
 */
export const SenderUntitled: Story = {
  args: { part: itemWith({ title: null }) },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("link", { name: "Untitled Chat" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Message text from Untitled Chat" }),
    ).toBeVisible();
  },
};

const LONG_BODY = "One line of a long report.\n".repeat(60);

/**
 * Only the start of a long body is in the transcript. The notice names the
 * artifact that holds the rest, and the body scrolls inside its own region.
 *
 * @summary a cut body names its artifact
 */
export const LongBodyInArtifact: Story = {
  args: {
    part: itemWith({
      body: LONG_BODY,
      artifactLocator: "artifact://write-3",
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button"));
    await expect(
      canvas.getByText(
        "Only the start is shown. The full message was stored as artifact://write-3.",
      ),
    ).toBeVisible();

    const body = canvas.getByRole("group", { name: "Message text" });
    await expect(within(body).getByText(/One line/)).toBeVisible();
    await expect(body.scrollHeight).toBeGreaterThan(body.clientHeight);
  },
};

/**
 * No artifact holds the rest of this body, so the notice says how much Stead
 * left out.
 *
 * @summary a cut body without an artifact says how much is missing
 */
export const LongBodyCut: Story = {
  args: { part: itemWith({ body: LONG_BODY, omittedCharacters: 34_000 }) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button"));
    await expect(
      canvas.getByText("Only the start is shown. Characters left out: 34,000."),
    ).toBeVisible();
  },
};

const REPLY_TRIGGER = { name: "Reply text from Release planning" };

/**
 * A Run in another Chat answered a message of this Chat, and the notice marks
 * the body as the final reply of that Run. The reply is text of another model,
 * so its markup stays text.
 *
 * @summary a fallback relay is marked as a relay
 */
export const FallbackRelay: Story = {
  args: {
    part: withPayload(relayItem, {
      ...relayItem.data.payload,
      body: MARKUP_BODY,
    }),
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const link = await canvas.findByRole("link", { name: "Release planning" });
    await expect(link).toHaveAttribute("href", SENDER_PATH);
    await expect(canvas.getByText(/^Final reply from/)).toHaveTextContent(
      "Final reply from Release planning",
    );
    await expect(canvas.queryByText(/Message from/)).toBeNull();

    await userEvent.click(canvas.getByRole("button", REPLY_TRIGGER));

    const body = canvas.getByRole("group", { name: "Reply text" });
    await expect(body).toBeVisible();
    await expect(body.textContent).toBe(MARKUP_BODY);
    await expect(
      canvasElement.querySelectorAll("img, b, strong, h1, script"),
    ).toHaveLength(0);
    await expect(canvas.getAllByRole("link")).toEqual([link]);
    await expect(canvas.queryByText(/Only the start is shown/)).toBeNull();
  },
};

/**
 * Only the start of a long final reply is in this transcript. The notice names
 * the message that holds all of it.
 *
 * @summary a cut reply names its message
 */
export const LongFallbackRelay: Story = {
  args: {
    part: withPayload(relayItem, {
      ...relayItem.data.payload,
      body: LONG_BODY,
      omittedCharacters: 34_000,
    }),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", REPLY_TRIGGER));
    await expect(
      canvas.getByText(
        `Only the start is shown. The full reply was stored as ${relayItem.data.payload.replyLocator}.`,
      ),
    ).toBeVisible();
  },
};

/**
 * A Run in another Chat that answered a message of this Chat has expired. The
 * notice names that Chat and the status, and it has no control, because no text
 * came with it.
 *
 * @summary a failure notice has no body to expand
 */
export const FailureNotice: Story = {
  args: { part: failureItem },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("link", { name: "Release planning" }),
    ).toHaveAttribute("href", SENDER_PATH);
    await expect(canvas.getByText(/^The Run in/)).toHaveTextContent(
      "The Run in Release planning expired",
    );
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

/**
 * The Run failed, and the owner has deleted its Chat, which had a title with
 * markup. The title stays as plain text.
 *
 * @summary a failure notice of a deleted Chat
 */
export const FailureNoticeOfADeletedChat: Story = {
  args: {
    part: withPayload(failureItem, {
      ...failureItem.data.payload,
      title: "<b>Plan</b>",
      endedRunStatus: "failed",
    }),
  },
  beforeEach: () => answerSenderChat(null),
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText(/^The Run in/)).toHaveTextContent(
      "The Run in <b>Plan</b> failed",
    );
    await expect(canvasElement.querySelector("b")).toBeNull();
    await expect(canvas.queryByRole("link")).toBeNull();
  },
};

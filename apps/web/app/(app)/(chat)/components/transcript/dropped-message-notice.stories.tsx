import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";

import { droppedRelay } from "@/lib/services/chat/context-part-fixtures";
import { jsonResponse } from "@/lib/test-support/fetch-responses";
import { DroppedMessageNotice } from "./dropped-message-notice";

const reads: Array<string> = [];

/** Answers each read of the other Chat with its card, and records the read. */
function answerOtherChat() {
  const originalFetch = globalThis.fetch;
  reads.length = 0;

  globalThis.fetch = async (input) => {
    reads.push(input instanceof Request ? input.url : String(input));

    return jsonResponse({ id: droppedRelay.recipientChatId, title: "Now" });
  };

  return () => {
    globalThis.fetch = originalFetch;
  };
}

const meta = {
  component: DroppedMessageNotice,
  tags: ["autodocs"],
  args: { dropped: droppedRelay },
  parameters: { layout: "padded" },
  beforeEach: answerOtherChat,
} satisfies Meta<typeof DroppedMessageNotice>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The write chain was at its limit when the Run ended, so the final reply did
 * not go to the Chat that wrote first. The notice links to that Chat.
 *
 * @summary the limit dropped a relay
 */
export const WriteChainLimit: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("link", { name: "Release planning" }),
    ).toHaveAttribute("href", `/chat/${droppedRelay.recipientChatId}`);
    await expect(canvas.getByText(/did not go to/)).toHaveTextContent(
      "The final reply did not go to Release planning: the write chain reached its limit.",
    );
  },
};

/**
 * Each other reason, for a fallback relay and for a failure notice.
 *
 * @summary the kind and the reason of each dropped message
 */
export const OtherReasons: Story = {
  render: () => (
    <>
      <DroppedMessageNotice
        dropped={{ ...droppedRelay, reason: "chat_archived" }}
      />
      <DroppedMessageNotice
        dropped={{ ...droppedRelay, kind: "failure", reason: "unavailable" }}
      />
      <DroppedMessageNotice
        dropped={{
          ...droppedRelay,
          kind: "failure",
          reason: "chat_not_found",
          recipientTitle: null,
        }}
      />
    </>
  ),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findAllByRole("link", { name: "Release planning" }),
    ).toHaveLength(2);
    await expect(
      canvas.getAllByText(/did not go to/).map((notice) => notice.textContent),
    ).toEqual([
      "The final reply did not go to Release planning: the Chat was archived.",
      "The failure notice did not go to Release planning: the Chat could not start a Run.",
      "The failure notice did not go to Untitled Chat: the Chat no longer exists.",
    ]);
  },
};

/**
 * The owner deleted the other Chat. Its title, which has markup, stays as plain
 * text, and the notice does not look for the Chat.
 *
 * @summary a deleted Chat has a title and no link
 */
export const DeletedChat: Story = {
  args: {
    dropped: {
      ...droppedRelay,
      reason: "chat_not_found",
      recipientTitle: "<b>Plan</b> [here](https://example.com)",
    },
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText(/did not go to/)).toHaveTextContent(
      "The final reply did not go to <b>Plan</b> [here](https://example.com): the Chat no longer exists.",
    );
    await expect(canvasElement.querySelectorAll("a, b")).toHaveLength(0);
    await expect(reads).toEqual([]);
  },
};

/**
 * An identifier that is not one makes no link and starts no read.
 *
 * @summary a malformed Chat identifier has no link
 */
export const MalformedChatId: Story = {
  args: { dropped: { ...droppedRelay, recipientChatId: "../settings" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/did not go to/)).toBeVisible();
    await expect(canvas.queryByRole("link")).toBeNull();
    await expect(reads).toEqual([]);
  },
};

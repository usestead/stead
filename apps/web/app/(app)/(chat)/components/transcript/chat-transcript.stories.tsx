import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { UIMessage } from "ai";
import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { ChatMarkdownProvider } from "../session/use-chat-markdown-ready";
import { ChatTranscriptMessageList } from "./chat-transcript";

const RUN_ID = "a5dc235e-1de8-4aad-84d8-e0e247b6a135";

/** A steer or a notice ends a segment, so one Run stores several replies. */
const MESSAGES = Array.from({ length: 8 }, (_, index): UIMessage => ({
  id: `stored-${index}`,
  role: index % 2 === 0 ? "user" : "assistant",
  parts: [{ type: "text", text: `Message ${index + 1}` }],
  metadata: { seq: index + 1, usage: { runId: RUN_ID } },
}));

/** Opens on the newer half of the Chat; the button prepends the older half. */
function PagedTranscript(
  props: ComponentProps<typeof ChatTranscriptMessageList>,
) {
  const [older, setOlder] = useState(false);

  return (
    <ChatMarkdownProvider>
      <button type="button" onClick={() => setOlder(true)}>
        Load older
      </button>
      <ChatTranscriptMessageList
        {...props}
        displayMessages={
          older ? props.displayMessages : props.displayMessages.slice(4)
        }
      />
    </ChatMarkdownProvider>
  );
}

const meta = {
  component: ChatTranscriptMessageList,
  parameters: { layout: "padded" },
  args: {
    chatId: "chat-1",
    displayMessages: MESSAGES,
    compaction: null,
    compactionIndex: 0,
    availableModels: [],
    roles: [],
    status: "ready",
    latestRun: null,
    droppedMessages: [],
    onFollowUp: fn(),
    onInspectContext: fn(),
    onForked: fn(),
  },
  render: (args) => <PagedTranscript {...args} />,
} satisfies Meta<typeof ChatTranscriptMessageList>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The ids of the rows on screen, top to bottom. */
function rowIds(canvasElement: HTMLElement) {
  return [
    ...canvasElement.querySelectorAll<HTMLElement>("[data-message-key]"),
  ].map((row) => row.id);
}

/**
 * One Run stored every reply here. Each one shows once and in order after an
 * older page is prepended.
 *
 * @summary replies of one Run stay unique when an older page loads
 */
export const OlderPageOfOneRun: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(rowIds(canvasElement)).toEqual([
        "msg-5",
        "msg-6",
        "msg-7",
        "msg-8",
      ]),
    );
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Load older" }),
    );
    await waitFor(() =>
      expect(rowIds(canvasElement)).toEqual(
        MESSAGES.map((_, index) => `msg-${index + 1}`),
      ),
    );
  },
};

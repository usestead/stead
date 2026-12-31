import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { UIMessage } from "ai";
import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { ChatMarkdownProvider } from "../session/use-chat-markdown-ready";
import { ChatTranscript, ChatTranscriptMessageList } from "./chat-transcript";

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

/** The Markdown renderers load on demand, which can take the dev server a while. */
const FIRST_ROWS = { timeout: 10_000 };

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
    await waitFor(
      () =>
        expect(rowIds(canvasElement)).toEqual([
          "msg-5",
          "msg-6",
          "msg-7",
          "msg-8",
        ]),
      FIRST_ROWS,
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

const LONG_CHAT = Array.from({ length: 60 }, (_, index): UIMessage => ({
  id: `long-${index}`,
  role: index % 2 === 0 ? "user" : "assistant",
  parts: [{ type: "text", text: `Message ${index + 1}` }],
  metadata: { seq: index + 1 },
}));

/** The whole transcript, on its newest 20 messages until the button is pressed. */
function LongChat(props: ComponentProps<typeof ChatTranscriptMessageList>) {
  const [older, setOlder] = useState(false);

  return (
    <ChatMarkdownProvider>
      <button type="button" onClick={() => setOlder(true)}>
        Load older
      </button>
      <div className="flex h-96 flex-col">
        <ChatTranscript
          {...props}
          displayMessages={older ? LONG_CHAT : LONG_CHAT.slice(40)}
          olderHistory={{
            hasOlder: !older,
            isLoading: false,
            loadedAt: 1,
            load: fn(),
          }}
          displayedError={undefined}
          targetSeq={null}
        />
      </div>
    </ChatMarkdownProvider>
  );
}

/**
 * An older page of 40 messages arrives a few rows at a time, so the browser can
 * paint and scroll between them. The message that the reader looks at stays where
 * it is.
 *
 * @summary an older page fills in above the reader, who does not move
 */
export const OlderPageArrivesInSteps: Story = {
  tags: ["ai-generated"],
  argTypes: { displayMessages: { control: false } },
  render: (args) => <LongChat {...args} />,
  play: async ({ canvas, canvasElement }) => {
    await waitFor(
      () => expect(rowIds(canvasElement)).toHaveLength(20),
      FIRST_ROWS,
    );
    const read = canvas.getByText("Message 45");
    read.closest('[data-slot="message"]')?.scrollIntoView({ block: "center" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const top = read.getBoundingClientRect().top;
    const counts = new Set<number>();

    const observer = new MutationObserver(() =>
      counts.add(rowIds(canvasElement).length),
    );

    observer.observe(canvasElement, { childList: true, subtree: true });

    // Not `userEvent`: it finishes all of React's work before it returns.
    canvas.getByRole("button", { name: "Load older" }).click();
    await waitFor(() => expect(rowIds(canvasElement)).toHaveLength(60), {
      timeout: 5000,
    });
    observer.disconnect();

    await expect(counts.size).toBeGreaterThan(5);
    // Each step rounds to a whole pixel, so a few steps can add up to some.
    await expect(Math.abs(read.getBoundingClientRect().top - top)).toBeLessThan(
      6,
    );
  },
};

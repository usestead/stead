import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { UIMessage } from "ai";
import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { compactionBoundaryIndex } from "@/lib/services/chat/compaction";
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

const LONG_CHAT = Array.from({ length: 60 }, (_, index) => ({
  id: `long-${index}`,
  role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
  parts: [{ type: "text" as const, text: `Message ${index + 1}` }],
  metadata: { seq: index + 1 },
}));

/** The whole transcript, on its newest 20 messages until the button is pressed. */
function LongChat(props: ComponentProps<typeof ChatTranscriptMessageList>) {
  const [older, setOlder] = useState(false);
  const shown = older ? LONG_CHAT : LONG_CHAT.slice(40);

  return (
    <ChatMarkdownProvider>
      <button type="button" onClick={() => setOlder(true)}>
        Load older
      </button>
      <div className="flex h-96 flex-col">
        <ChatTranscript
          {...props}
          displayMessages={shown}
          compactionIndex={compactionBoundaryIndex(
            shown,
            props.compaction?.absorbedThroughSeq,
          )}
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

/**
 * The button shows once the reader scrolls up. It goes to the nearest own message
 * above the view, and the next press to the one before it. It never stops at a reply.
 *
 * @summary going up through the reader's own messages
 */
export const GoUpToOwnMessage: Story = {
  tags: ["ai-generated"],
  argTypes: { displayMessages: { control: false } },
  render: (args) => <LongChat {...args} />,
  play: async ({ canvas, canvasElement }) => {
    await waitFor(
      () => expect(rowIds(canvasElement)).toHaveLength(20),
      FIRST_ROWS,
    );
    const goUp = { name: "Previous message" };
    await expect(canvas.queryByRole("button", goUp)).toBeNull();

    // The transcript goes to its end first, and only then can a reader leave it.
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Message 50 is a reply, and it starts exactly where the view starts.
    canvas
      .getByText("Message 50")
      .closest('[data-slot="message"]')
      ?.scrollIntoView({ block: "start" });

    const viewTop = canvas.getByRole("log").getBoundingClientRect().top;

    for (const own of ["Message 49", "Message 47"]) {
      await userEvent.click(await canvas.findByRole("button", goUp));
      await waitFor(() => {
        const row = canvas.getByText(own).closest('[data-slot="message"]');
        const top = (row?.getBoundingClientRect().top ?? 0) - viewTop;
        void expect(Math.abs(top - 64)).toBeLessThan(2);
      });
    }

    await userEvent.click(
      canvas.getByRole("button", { name: "Scroll to latest message" }),
    );
    await waitFor(() => expect(canvas.queryByRole("button", goUp)).toBeNull());
  },
};

/** The rows that have a compaction marker right above them. */
function rowsUnderMarkers(canvasElement: HTMLElement) {
  return [
    ...canvasElement.querySelectorAll<HTMLElement>("[data-message-key]"),
  ].flatMap((row) =>
    /context compacted/iu.test(row.previousElementSibling?.textContent ?? "")
      ? [row.id]
      : [],
  );
}

/**
 * The compaction marker sits above the first message after the checkpoint. Until
 * that message is on the screen, the marker sits above the oldest one shown, so it
 * never leaves the transcript while an older page arrives.
 *
 * @summary the compaction marker keeps its place as an older page arrives
 */
export const CompactionMarkerAsOlderPageArrives: Story = {
  tags: ["ai-generated"],
  args: {
    compaction: {
      absorbedThroughSeq: 20,
      summary: "Earlier discussion summarized.",
      createdAt: "2026-01-01T00:00:00.000Z",
      absorbedMessageCount: 20,
      stats: { beforeTokens: 2000, afterTokens: 500, modelId: null },
    },
  },
  argTypes: { displayMessages: { control: false } },
  render: (args) => <LongChat {...args} />,
  play: async ({ canvas, canvasElement }) => {
    await waitFor(
      () => expect(rowIds(canvasElement)).toHaveLength(20),
      FIRST_ROWS,
    );
    await expect(rowsUnderMarkers(canvasElement)).toEqual(["msg-41"]);
    const misplaced: Array<unknown> = [];

    const observer = new MutationObserver(() => {
      const rows = rowIds(canvasElement);
      const under = rowsUnderMarkers(canvasElement);
      const expected = rows.includes("msg-21") ? "msg-21" : rows[0];

      if (under.length !== 1 || under[0] !== expected) {
        misplaced.push({ under, expected });
      }
    });

    observer.observe(canvasElement, { childList: true, subtree: true });

    canvas.getByRole("button", { name: "Load older" }).click();
    await waitFor(() => expect(rowIds(canvasElement)).toHaveLength(60), {
      timeout: 5000,
    });
    observer.disconnect();

    await expect(misplaced).toEqual([]);
    await expect(rowsUnderMarkers(canvasElement)).toEqual(["msg-21"]);
  },
};

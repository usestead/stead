import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import {
  Conversation,
  ConversationContent,
} from "@workspace/ui/components/ai-elements/conversation";
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentProps,
} from "react";
import { expect, fireEvent, fn, waitFor, within } from "storybook/test";
import { useStickToBottomContext } from "use-stick-to-bottom";

import { ChatLoadOlder, type OlderHistory } from "./chat-load-older";

const MESSAGE_TEXT = "Here is the snippet you asked for.";
const CODE_TEXT = "const answer = 42;";
const OUTSIDE_TEXT = "Notes beside the chat";

/** The transcript's scroller, the content it scrolls, and the code block. */
function transcript(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  // SAFETY: Conversation renders its scroller as the log's only child.
  const scroller = canvas.getByRole("log").firstElementChild as HTMLElement;
  // SAFETY: the scroller holds the content it scrolls as its only child.
  const content = scroller.firstElementChild as HTMLElement;

  return { scroller, content, code: canvas.getByText(CODE_TEXT) };
}

/** How far the scroller's top edge sits above its farthest reachable point. */
function distanceFromBottom(scroller: HTMLElement) {
  return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
}

/** Waits until the transcript has landed on its newest line. */
async function landedAtBottom(scroller: HTMLElement) {
  await waitFor(() => expect(distanceFromBottom(scroller)).toBeLessThan(2));
}

/**
 * Grows the code block, as a late syntax highlight does, and resolves with the
 * scroll position in the frame that first shows the growth.
 *
 * The position is read from a ResizeObserver created after the transcript's
 * own, so its callback runs after theirs in that same frame: before the
 * browser paints it, and before the stick-to-bottom library's
 * requestAnimationFrame-deferred catch-up runs in the next frame. A newly
 * observed element always gets one report, so a report that shows no growth
 * is ignored: without a growth the promise never resolves and the story fails.
 */
function growCodeAndMeasure(
  content: HTMLElement,
  code: HTMLElement,
  scroller: HTMLElement,
) {
  const heightBefore = content.getBoundingClientRect().height;

  return new Promise<{ scrollTop: number; distance: number }>((resolve) => {
    const observer = new ResizeObserver(() => {
      if (content.getBoundingClientRect().height <= heightBefore) return;
      observer.disconnect();
      resolve({
        scrollTop: scroller.scrollTop,
        distance: distanceFromBottom(scroller),
      });
    });

    observer.observe(content);
    code.style.height = "700px";
  });
}

/** Selects from `anchorNode` at `anchorOffset` to `focusNode` at `focusOffset`. */
function select(
  anchorNode: Node,
  anchorOffset: number,
  focusNode: Node,
  focusOffset: number,
) {
  const selection = document.getSelection();

  if (!selection) throw new Error("the page has no selection");
  selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);

  return selection;
}

const LOADED: OlderHistory = {
  hasOlder: false,
  isLoading: false,
  isFetching: false,
  loadedAt: 1,
  load: fn(),
};

/** Resolves in the frame after the first intersection report for `element`, when
 *  every observer that already watched it has reported too. */
function intersectionReported(element: HTMLElement) {
  return new Promise<void>((resolve) => {
    const observer = new IntersectionObserver(() => {
      observer.disconnect();
      requestAnimationFrame(() => resolve());
    });

    observer.observe(element);
  });
}

/** The text node `element` renders its text in. */
function textOf(element: HTMLElement) {
  const text = element.firstChild;

  if (!(text instanceof Text)) throw new Error("expected a text node");

  return text;
}

const meta = {
  component: ChatLoadOlder,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  // The whole history is loaded, so the sentinel itself renders nothing: what
  // these stories show is the scroll position it keeps while the transcript's
  // content grows.
  args: { history: LOADED, streaming: false, oldestMessageKey: "m-1" },
  beforeEach: () => () => {
    document.getSelection()?.removeAllRanges();
  },
  // A transcript as the chat page builds one: a bounded log that lands on the
  // newest message instantly, its one message tall enough to scroll, and a
  // note outside the log a selection can start from.
  render: (args) => (
    <div className="flex flex-col gap-4">
      <div className="flex h-72 flex-col">
        <Conversation initial="instant" resize="instant">
          <ConversationContent>
            <ChatLoadOlder {...args} />
            <div data-message-key="m-1" className="flex flex-col gap-2">
              <p>{MESSAGE_TEXT}</p>
              <pre className="h-100 rounded-md bg-muted p-2">{CODE_TEXT}</pre>
              {/* A real message carries its actions; one is also what lets a
                  keyboard reach the scrolling log. */}
              <button type="button" className="self-start text-sm">
                Copy
              </button>
            </div>
          </ConversationContent>
        </Conversation>
      </div>
      <p>{OUTSIDE_TEXT}</p>
    </div>
  ),
} satisfies Meta<typeof ChatLoadOlder>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A reader at the newest message stays there when the message grows: the
 * very frame that first shows the taller code block already shows its end.
 *
 * @summary stuck to the bottom: content growth never paints off-bottom
 */
export const StaysPinnedAsContentGrows: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const { scroller, content, code } = transcript(canvasElement);
    await landedAtBottom(scroller);
    const restingTop = scroller.scrollTop;

    const frame = await growCodeAndMeasure(content, code, scroller);

    await expect(frame.scrollTop).toBeGreaterThan(restingTop);
    await expect(frame.distance).toBeLessThan(2);
  },
};

/**
 * A reader who scrolled up to read earlier text is left where they are when
 * the message grows below them.
 *
 * @summary scrolled away: content growth leaves the reader in place
 */
export const LeavesAReaderWhoScrolledAway: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const { scroller, content, code } = transcript(canvasElement);
    await landedAtBottom(scroller);

    // The reader wheels up and the transcript scrolls with them.
    fireEvent.wheel(scroller, { deltaY: -120 });
    scroller.scrollTop = 40;

    const frame = await growCodeAndMeasure(content, code, scroller);

    await expect(frame.scrollTop).toBe(40);
  },
};

/**
 * A short transcript starts with its top already inside the prefetch band, so
 * scrolling up brings no new intersection. The older page loads anyway, once
 * the reader leaves the bottom and not before.
 *
 * @summary short transcript: scrolling up loads the older page
 */
export const LoadsOlderFromAShortTranscript: Story = {
  tags: ["ai-generated"],
  args: { history: { ...LOADED, hasOlder: true, load: fn() } },
  play: async ({ args, canvasElement }) => {
    const { scroller } = transcript(canvasElement);
    await landedAtBottom(scroller);
    await intersectionReported(
      within(canvasElement).getByTestId("chat-load-older"),
    );
    await expect(args.history.load).not.toHaveBeenCalled();

    fireEvent.wheel(scroller, { deltaY: -120 });
    scroller.scrollTop = 40;

    await waitFor(() => expect(args.history.load).toHaveBeenCalled());
  },
};

/**
 * A reader selecting text in the message is not scrolled out from under the
 * selection when the message grows.
 *
 * @summary selecting transcript text: content growth does not yank the reader
 */
export const KeepsAReaderSelectingText: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const { scroller, content, code } = transcript(canvasElement);
    await landedAtBottom(scroller);
    const restingTop = scroller.scrollTop;
    const message = textOf(within(canvasElement).getByText(MESSAGE_TEXT));
    await expect(select(message, 0, message, 4).toString()).toBe("Here");

    const frame = await growCodeAndMeasure(content, code, scroller);

    await expect(frame.scrollTop).toBe(restingTop);
  },
};

/**
 * A selection dragged backwards from the note outside the transcript into the
 * message holds the reader in place too, though it starts outside the log.
 *
 * @summary a reverse selection into the transcript: no yank either
 */
export const KeepsAReverseSelectionFromOutside: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const { scroller, content, code } = transcript(canvasElement);
    await landedAtBottom(scroller);
    const restingTop = scroller.scrollTop;
    const outside = textOf(canvas.getByText(OUTSIDE_TEXT));
    const message = textOf(canvas.getByText(MESSAGE_TEXT));

    const selection = select(outside, OUTSIDE_TEXT.length, message, 2);
    // The selection starts outside the log and ends inside the message.
    await expect(selection.anchorNode).toBe(outside);
    await expect(content.contains(selection.focusNode)).toBe(true);

    const frame = await growCodeAndMeasure(content, code, scroller);

    await expect(frame.scrollTop).toBe(restingTop);
  },
};

/** What the paged stories serve: each load answers with the next entry. */
type PageAnswer = "rows" | "no new row" | "failure" | "cancelled by a reread";

const loads = fn<(answer: PageAnswer) => void>();

/** `PagedChat` owns every prop of the component, so a control would do nothing. */
const PAGED_ARG_TYPES = {
  history: { control: false },
  streaming: { control: false },
  oldestMessageKey: { control: false },
} as const;

/**
 * A chat of one-line messages behind real paging state. `answers` is what each
 * load brings; `target` opens on that message the way a `#msg-N` link does.
 */
function PagedChat({
  answers,
  rowsPerPage = 1,
  streaming = false,
  target = false,
}: {
  answers: ReadonlyArray<PageAnswer>;
  rowsPerPage?: number;
  streaming?: boolean;
  target?: boolean;
}) {
  const [{ asked, loadedAt, oldest, isFetching }, setPaging] = useState({
    asked: 0,
    loadedAt: 1,
    oldest: 100,
    isFetching: false,
  });

  const [replying, setReplying] = useState(streaming);

  const load = useCallback(() => {
    const answer = answers[asked];

    if (answer === undefined) return;
    loads(answer);
    setPaging((paging) => ({ ...paging, isFetching: true }));
    setTimeout(
      () =>
        setPaging((paging) => ({
          asked: paging.asked + 1,
          // Each successful read moves this, also one that cancelled the load.
          loadedAt: paging.loadedAt + (answer === "failure" ? 0 : 1),
          oldest: paging.oldest - (answer === "rows" ? rowsPerPage : 0),
          isFetching: false,
        })),
      20,
    );
  }, [answers, asked, rowsPerPage]);

  const history = useMemo<OlderHistory>(
    () => ({
      hasOlder: asked < answers.length || answers.includes("failure"),
      isLoading: isFetching,
      isFetching,
      loadedAt,
      load,
    }),
    [answers, asked, isFetching, load, loadedAt],
  );

  return (
    <div className="flex h-72 flex-col">
      <button type="button" onClick={() => setReplying(false)}>
        End the reply
      </button>
      <Conversation initial="instant" resize="instant">
        <ConversationContent>
          {target ? <StopAtTarget /> : null}
          <ChatLoadOlder
            history={history}
            streaming={replying}
            oldestMessageKey={`m-${oldest}`}
          />
          {Array.from({ length: 101 - oldest }, (_, at) => (
            <p key={oldest + at} data-message-key={`m-${oldest + at}`}>
              Message {oldest + at}
            </p>
          ))}
          {/* Lets a keyboard reach the scrolling log, as a real action does. */}
          <button type="button">Copy</button>
        </ConversationContent>
      </Conversation>
    </div>
  );
}

/** Leaves the bottom lock at mount, as a message link does. */
function StopAtTarget() {
  const { stopScroll } = useStickToBottomContext();

  useLayoutEffect(() => {
    stopScroll();
  }, [stopScroll]);

  return null;
}

/** The scroller of a paged story. */
function pagedScroller(canvasElement: HTMLElement) {
  // SAFETY: Conversation renders its scroller as the log's only child.
  return within(canvasElement).getByRole("log")
    .firstElementChild as HTMLElement;
}

const overflows = (scroller: HTMLElement) =>
  scroller.scrollHeight > scroller.clientHeight;

/** Long enough for a load that should not happen to happen. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

/**
 * A page can hold one long reply that folds into a line, which leaves nothing to
 * scroll. Older pages load until the transcript can scroll, and no further.
 *
 * @summary a page that fits the screen loads older pages by itself
 */
export const FillsAShortPage: Story = {
  tags: ["ai-generated"],
  argTypes: PAGED_ARG_TYPES,
  render: () => (
    <PagedChat answers={Array.from({ length: 20 }, () => "rows")} />
  ),
  beforeEach: () => void loads.mockClear(),
  play: async ({ canvasElement }) => {
    const scroller = pagedScroller(canvasElement);
    await waitFor(() => expect(overflows(scroller)).toBe(true));
    await settle();
    const count = loads.mock.calls.length;
    await expect(count).toBeGreaterThan(1);
    await expect(count).toBeLessThan(10);
    // The reader still sees the newest message.
    await expect(distanceFromBottom(scroller)).toBeLessThan(2);
  },
};

/**
 * While a reply streams the transcript takes no stored row, so a short page waits
 * for the reply to end.
 *
 * @summary a short page waits for the streaming reply
 */
export const WaitsForTheStreamingReply: Story = {
  tags: ["ai-generated"],
  argTypes: PAGED_ARG_TYPES,
  render: () => <PagedChat streaming answers={["rows", "rows"]} />,
  beforeEach: () => void loads.mockClear(),
  play: async ({ canvas, userEvent }) => {
    await settle();
    await expect(loads).not.toHaveBeenCalled();

    await userEvent.click(
      canvas.getByRole("button", { name: "End the reply" }),
    );
    await waitFor(() => expect(loads).toHaveBeenCalled());
  },
};

/**
 * A failed load does not repeat by itself.
 *
 * @summary an automatic load that fails is not repeated
 */
export const DoesNotRepeatAFailedLoad: Story = {
  tags: ["ai-generated"],
  argTypes: PAGED_ARG_TYPES,
  render: () => <PagedChat answers={["failure", "rows"]} />,
  beforeEach: () => void loads.mockClear(),
  play: async () => {
    await waitFor(() => expect(loads).toHaveBeenCalledTimes(1));
    await settle();
    await expect(loads.mock.calls).toEqual([["failure"]]);
  },
};

/**
 * After the loaded pages are read again, the next page can bring only messages
 * that the transcript already has. The one after it still loads.
 *
 * @summary a page without a new message does not stop the loading
 */
export const GoesPastAPageWithoutANewMessage: Story = {
  tags: ["ai-generated"],
  argTypes: PAGED_ARG_TYPES,
  render: () => (
    <PagedChat
      answers={[
        "no new row",
        ...Array.from({ length: 12 }, () => "rows" as const),
      ]}
    />
  ),
  beforeEach: () => void loads.mockClear(),
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(overflows(pagedScroller(canvasElement))).toBe(true),
    );
    await expect(loads.mock.calls.slice(0, 2)).toEqual([
      ["no new row"],
      ["rows"],
    ]);
  },
};

/**
 * A Chat reads its history again soon after it opens, which cancels a load that
 * is on its way. The load starts again after that read.
 *
 * @summary a load that another read cancelled starts again
 */
export const LoadsAgainAfterACancelledLoad: Story = {
  tags: ["ai-generated"],
  argTypes: PAGED_ARG_TYPES,
  render: () => (
    <PagedChat
      answers={[
        "cancelled by a reread",
        ...Array.from({ length: 12 }, () => "rows" as const),
      ]}
    />
  ),
  beforeEach: () => void loads.mockClear(),
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(overflows(pagedScroller(canvasElement))).toBe(true),
    );
    await expect(loads.mock.calls.slice(0, 2)).toEqual([
      ["cancelled by a reread"],
      ["rows"],
    ]);
  },
};

/**
 * A link to a message opens a page that ends with it. The message stays in view
 * while older pages load above it.
 *
 * @summary a linked message stays in view as a short page fills
 */
export const KeepsALinkedMessageInView: Story = {
  tags: ["ai-generated"],
  argTypes: PAGED_ARG_TYPES,
  // One page is taller than the screen, so it would push the message out.
  render: () => <PagedChat target rowsPerPage={12} answers={["rows"]} />,
  beforeEach: () => void loads.mockClear(),
  play: async ({ canvas, canvasElement }) => {
    const scroller = pagedScroller(canvasElement);
    await waitFor(() => expect(overflows(scroller)).toBe(true));
    await settle();
    const view = scroller.getBoundingClientRect();
    const linked = canvas.getByText("Message 100").getBoundingClientRect();
    await expect(linked.top).toBeGreaterThanOrEqual(view.top - 1);
    await expect(linked.bottom).toBeLessThanOrEqual(view.bottom + 1);
  },
};

/**
 * A reader who reaches the top while the history is read again would have their
 * load dropped. It starts when that read ends, without another scroll.
 *
 * @summary a scroll during another read still loads the older page
 */
export const LoadsAfterTheReadInFlight: Story = {
  tags: ["ai-generated"],
  args: {
    history: { ...LOADED, hasOlder: true, isFetching: true, load: fn() },
  },
  render: (args) => <RereadTranscript {...args} />,
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    const scroller = pagedScroller(canvasElement);
    await landedAtBottom(scroller);
    fireEvent.wheel(scroller, { deltaY: -120 });
    scroller.scrollTop = 0;
    await settle();
    await expect(args.history.load).not.toHaveBeenCalled();

    await userEvent.click(canvas.getByRole("button", { name: "End the read" }));
    await waitFor(() => expect(args.history.load).toHaveBeenCalled());
  },
};

/** The default transcript, whose read in flight ends at a click. */
function RereadTranscript(args: ComponentProps<typeof ChatLoadOlder>) {
  const [done, setDone] = useState(false);

  const history = useMemo(
    () =>
      done ? { ...args.history, isFetching: false, loadedAt: 2 } : args.history,
    [args.history, done],
  );

  return (
    <div className="flex h-72 flex-col">
      <button type="button" onClick={() => setDone(true)}>
        End the read
      </button>
      <Conversation initial="instant" resize="instant">
        <ConversationContent>
          <ChatLoadOlder {...args} history={history} />
          <div data-message-key="m-1" className="h-150">
            <button type="button">Copy</button>
          </div>
        </ConversationContent>
      </Conversation>
    </div>
  );
}

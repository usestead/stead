// @vitest-environment jsdom

/**
 * Container exception (testing rule 5): quantitative + regression harness for
 * stream-tick reconcile cost on the production memoized row (via render
 * probe), not a local stand-in. Mocks nothing — anti-slop forbids module
 * mocks; the probe fires only when memo allows a render.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ChatStatus, UIMessage } from "ai";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@workspace/ui/components/ai-elements/tool";

import { droppedRelay } from "@/lib/services/chat/context-part-fixtures";
import {
  mergeTrustedModelContextParts,
  messageRenderKeys,
} from "@/lib/services/chat/history";

import {
  ChatMarkdownGate,
  ChatMarkdownProvider,
} from "../session/use-chat-markdown-ready";
import {
  ChatTranscriptMessageList,
  setTranscriptRenderProbe,
} from "./chat-transcript";

const TOOL_COUNT = 87;
const STREAM_TICKS = 50;
const EMPTY_MODELS: ReadonlyArray<never> = [];
const EMPTY_ROLES: ReadonlyArray<never> = [];
const NO_DROPPED_MESSAGES: ReadonlyArray<never> = [];
const onForked = () => {};
const onInspectContext = () => {};
const onFollowUp = () => {};

type ToolFixturePart = UIMessage["parts"][number] & {
  type: `tool-${string}`;
  state: "output-available";
  input: unknown;
  output: unknown;
  errorText?: string;
};

function isToolPart(part: UIMessage["parts"][number]): part is ToolFixturePart {
  return part.type.startsWith("tool-");
}

function fatAssistantMessage(id: string): UIMessage {
  const parts: Array<UIMessage["parts"][number]> = [];

  for (let i = 0; i < TOOL_COUNT; i += 1) {
    // SAFETY: vitest fixture — reasoning shape the Tool chrome skips and the
    // merge leaves untouched; the SDK part union is wider than this literal.
    const reasoningPart = {
      type: "reasoning",
      text: `step ${i}`,
      state: "done",
    } as UIMessage["parts"][number];

    // SAFETY: vitest fixture — tool-bash shape ToolHeader/Input/Output read;
    // the SDK part union is wider than this literal.
    const toolPart = {
      type: "tool-bash",
      toolCallId: `call-${i}`,
      state: "output-available",
      input: { command: `echo ${i}` },
      output: `ok-${i}`,
    } as UIMessage["parts"][number];

    parts.push(reasoningPart, toolPart);
  }

  parts.push({ type: "text", text: "Done." });

  return { id, role: "assistant", parts };
}

function ToolChrome({ parts }: { parts: UIMessage["parts"] }) {
  return (
    <>
      {parts.map((part, index) => {
        if (!isToolPart(part)) return null;

        return (
          <Tool key={`tool-${index}`}>
            <ToolHeader type={part.type} state={part.state} />
            <ToolContent>
              <ToolInput input={part.input} />
              <ToolOutput output={part.output} errorText={part.errorText} />
            </ToolContent>
          </Tool>
        );
      })}
    </>
  );
}

afterEach(() => {
  cleanup();
  setTranscriptRenderProbe(null);
});

beforeEach(() => {
  setTranscriptRenderProbe(null);
});

describe("chat transcript stream-tick cost (perf)", () => {
  it(
    "does not re-render an idle fat row across merge+memo stream ticks",
    { timeout: 30_000 },
    () => {
      const idle = fatAssistantMessage("assistant-idle");

      let live: UIMessage = {
        id: "assistant-live",
        role: "assistant",
        parts: [{ type: "text", text: "" }],
      };

      const rowRenderCounts = new Map<string, number>();
      setTranscriptRenderProbe({
        row(renderKey) {
          rowRenderCounts.set(
            renderKey,
            (rowRenderCounts.get(renderKey) ?? 0) + 1,
          );
        },
      });

      const view = render(
        <ChatTranscriptMessageList
          chatId="chat-1"
          displayMessages={mergeTrustedModelContextParts([idle, live], [])}
          compaction={null}
          compactionIndex={0}
          availableModels={EMPTY_MODELS}
          roles={EMPTY_ROLES}
          status="streaming"
          latestRun={null}
          droppedMessages={NO_DROPPED_MESSAGES}
          onFollowUp={onFollowUp}
          onInspectContext={onInspectContext}
          onForked={onForked}
        />,
      );

      const [idleKey, liveKey] = messageRenderKeys([idle, live]);
      const idleAfterMount = rowRenderCounts.get(idleKey) ?? 0;
      const liveAfterMount = rowRenderCounts.get(liveKey) ?? 0;
      expect(idleAfterMount).toBeGreaterThan(0);
      expect(liveAfterMount).toBeGreaterThan(0);

      const tickStart = performance.now();

      for (let tick = 0; tick < STREAM_TICKS; tick += 1) {
        live = {
          id: "assistant-live",
          role: "assistant",
          parts: [{ type: "text", text: `token-${tick}` }],
        };
        const displayMessages = mergeTrustedModelContextParts([idle, live], []);
        expect(displayMessages[0]).toBe(idle);
        view.rerender(
          <ChatTranscriptMessageList
            chatId="chat-1"
            displayMessages={displayMessages}
            compaction={null}
            compactionIndex={0}
            availableModels={EMPTY_MODELS}
            roles={EMPTY_ROLES}
            status="streaming"
            latestRun={null}
            droppedMessages={NO_DROPPED_MESSAGES}
            onFollowUp={onFollowUp}
            onInspectContext={onInspectContext}
            onForked={onForked}
          />,
        );
      }

      const tickMs = performance.now() - tickStart;

      const idleAfterTicks = rowRenderCounts.get(idleKey) ?? 0;
      const liveAfterTicks = rowRenderCounts.get(liveKey) ?? 0;

      console.log(
        JSON.stringify({
          metric: "idle-row-commits",
          toolCount: TOOL_COUNT,
          ticks: STREAM_TICKS,
          idleRenders: idleAfterTicks,
          liveRenders: liveAfterTicks,
          idleRendersDuringTicks: idleAfterTicks - idleAfterMount,
          liveRendersDuringTicks: liveAfterTicks - liveAfterMount,
          tickMs: Number(tickMs.toFixed(2)),
        }),
      );

      // Production memo + merge identity: idle fat turn must not re-render.
      // Removing memo from ChatTranscriptMessage fails this assertion.
      expect(idleAfterTicks - idleAfterMount).toBe(0);
      // Live must keep updating; exact count is React schedule-dependent
      // (StrictMode doubles, coalesced transitions undershoot).
      expect(liveAfterTicks - liveAfterMount).toBeGreaterThanOrEqual(1);

      view.unmount();
    },
  );

  it(
    "reports first-mount cost for 87 collapsed tool rows",
    { timeout: 30_000 },
    () => {
      const idle = fatAssistantMessage("assistant-idle");
      const t0 = performance.now();
      const view = render(<ToolChrome parts={idle.parts} />);
      const mountMs = performance.now() - t0;
      const tools = view.container.querySelectorAll("[data-transcript-tool]");

      console.log(
        JSON.stringify({
          metric: "tool-mount",
          toolCount: TOOL_COUNT,
          mountedTools: tools.length,
          mountMs: Number(mountMs.toFixed(2)),
          contentVisibility: tools[0]
            ? getComputedStyle(tools[0]).contentVisibility
            : null,
        }),
      );

      // Attribute the mount path landed on the production Tool chrome, not
      // the fixture loop length (that would be tautological).
      expect(tools.length).toBeGreaterThan(0);
      expect(tools[0]?.hasAttribute("data-transcript-tool")).toBe(true);
      view.unmount();
    },
  );
});

type TranscriptView = { messages: Array<UIMessage>; status: ChatStatus };

const MESSAGE_COUNT = 100;

/** A notice at the end of an idle turn. Its Chat is gone, so it reads none. */
const DROPPED_MESSAGES = [
  {
    rowId: "message-0",
    items: [{ ...droppedRelay, reason: "chat_not_found" as const }],
  },
];

const LIVE_ROW = `row-${MESSAGE_COUNT - 1}`;

/** A text part that records which row's body read it: the memo probe above
 *  cannot see a body that renders under its memo, as a context change makes
 *  it do. */
function recordedText(row: string, text: string, reads: Set<string>) {
  return {
    type: "text" as const,
    get text() {
      reads.add(row);

      return text;
    },
  };
}

/** 100 messages: the first carries a context item this app does not render,
 *  and the last is a live reply with many settled tool calls. */
function longConversation(reads: Set<string>): Array<UIMessage> {
  const settled = Array.from(
    { length: MESSAGE_COUNT - 1 },
    (_, index): UIMessage => ({
      id: `message-${index}`,
      role: index % 2 === 0 ? "user" : "assistant",
      parts: [
        ...(index === 0
          ? [
              {
                type: "data-context" as const,
                data: {
                  v: 1,
                  producer: "temporal",
                  form: "snapshot",
                  text: "now",
                },
              },
            ]
          : []),
        recordedText(`row-${index}`, `Message ${index}`, reads),
      ],
    }),
  );

  const tools = Array.from({ length: TOOL_COUNT }, (_, index) => ({
    type: "dynamic-tool" as const,
    toolName: "bash",
    toolCallId: `call-${index}`,
    state: "output-available" as const,
    get input() {
      reads.add(`tool-${index}`);

      return { command: `echo ${index}` };
    },
    output: { exitCode: 0, output: `ok-${index}` },
  }));

  return [
    ...settled,
    {
      id: "assistant-live",
      role: "assistant",
      parts: [...tools, recordedText(LIVE_ROW, "Answer", reads)],
    },
  ];
}

/** The live reply after one more text event: every other part is the same
 *  object, as the reply reducer keeps it. */
function withLiveText(
  messages: Array<UIMessage>,
  reads: Set<string>,
): Array<UIMessage> {
  return messages.map((message) =>
    message.id === "assistant-live"
      ? {
          ...message,
          parts: [
            ...message.parts.slice(0, -1),
            recordedText(LIVE_ROW, "Answer, continued", reads),
          ],
        }
      : message,
  );
}

/** Holds the view as the chat session does: every update renders the Markdown
 *  gate and merges the log again. */
function TranscriptSession({
  initial,
  onMounted,
}: {
  initial: TranscriptView;
  onMounted: (show: (view: TranscriptView) => void) => void;
}) {
  const [view, setView] = useState(initial);
  useEffect(() => onMounted(setView), [onMounted]);

  return (
    <ChatMarkdownProvider>
      <ChatMarkdownGate loading={null}>
        <ChatTranscriptMessageList
          chatId="chat-1"
          displayMessages={mergeTrustedModelContextParts(view.messages, [])}
          compaction={null}
          compactionIndex={0}
          availableModels={EMPTY_MODELS}
          roles={EMPTY_ROLES}
          status={view.status}
          latestRun={null}
          droppedMessages={DROPPED_MESSAGES}
          onFollowUp={onFollowUp}
          onInspectContext={onInspectContext}
          onForked={onForked}
        />
      </ChatMarkdownGate>
    </ChatMarkdownProvider>
  );
}

describe("chat transcript rows of one Run", () => {
  it(
    "shows each reply once after an older page is prepended",
    { timeout: 60_000 },
    async () => {
      const runId = "a5dc235e-1de8-4aad-84d8-e0e247b6a135";

      // A steer or a notice ends a segment, so one Run stores several replies.
      const messages = Array.from({ length: 8 }, (_, index): UIMessage => ({
        id: `stored-${index}`,
        role: index % 2 === 0 ? "user" : "assistant",
        parts: [{ type: "text", text: `Message ${index}` }],
        metadata: { seq: index + 1, usage: { runId } },
      }));

      let show: (view: TranscriptView) => void = () => {};

      const onMounted = (update: typeof show) => {
        show = update;
      };

      const { container } = render(
        <QueryClientProvider client={new QueryClient()}>
          <TranscriptSession
            initial={{ messages: messages.slice(4), status: "ready" }}
            onMounted={onMounted}
          />
        </QueryClientProvider>,
      );

      const rowIds = () =>
        [...container.querySelectorAll("[data-message-key]")].map(
          (row) => row.id,
        );

      await waitFor(
        () => expect(rowIds()).toEqual(["msg-5", "msg-6", "msg-7", "msg-8"]),
        { timeout: 30_000 },
      );
      act(() => show({ messages, status: "ready" }));
      expect(rowIds()).toEqual(messages.map((_, index) => `msg-${index + 1}`));
    },
  );
});

describe("chat transcript update cost (perf)", () => {
  it(
    "renders only the rows an update changes, in a chat of 100 messages",
    { timeout: 60_000 },
    async () => {
      const reads = new Set<string>();
      const before = longConversation(reads);
      const after = withLiveText(before, reads);
      let show: (view: TranscriptView) => void = () => {};

      const onMounted = (update: typeof show) => {
        show = update;
      };

      const { container } = render(
        <QueryClientProvider client={new QueryClient()}>
          <TranscriptSession
            initial={{ messages: before, status: "streaming" }}
            onMounted={onMounted}
          />
        </QueryClientProvider>,
      );

      // The renderer chunks load through the real dynamic import.
      await waitFor(
        () =>
          expect(container.querySelectorAll("[data-message-key]")).toHaveLength(
            MESSAGE_COUNT,
          ),
        { timeout: 30_000 },
      );
      // The folded tool calls render once the reader opens their group. They
      // stay open below, so the updates prove a settled call is not redrawn.
      expect(reads.size).toBe(MESSAGE_COUNT);
      fireEvent.click(
        screen.getByRole("button", {
          name: `Worked through ${TOOL_COUNT} steps`,
        }),
      );
      expect(reads.size).toBe(MESSAGE_COUNT + TOOL_COUNT);
      expect(container.textContent).toContain("the Chat no longer exists");

      function rendered(update: string, view: TranscriptView) {
        reads.clear();
        const start = performance.now();
        act(() => show(view));
        const rows = [...reads].filter((read) => read.startsWith("row-"));

        console.log(
          JSON.stringify({
            metric: "transcript-update",
            update,
            rows: rows.length,
            toolRows: reads.size - rows.length,
            ms: Number((performance.now() - start).toFixed(2)),
          }),
        );

        return [...reads];
      }

      expect
        .soft(
          rendered("stream event", { messages: after, status: "streaming" }),
        )
        .toEqual([LIVE_ROW]);
      // A keystroke renders the session again with the same log.
      expect
        .soft(rendered("keystroke", { messages: after, status: "streaming" }))
        .toEqual([]);
      expect
        .soft(
          rendered("status change", { messages: after, status: "submitted" }),
        )
        .toEqual([LIVE_ROW]);
      // Settling enables every row's fork button, but no settled tool call.
      expect
        .soft(rendered("settle", { messages: after, status: "ready" }))
        .toHaveLength(MESSAGE_COUNT);
    },
  );
});

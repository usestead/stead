import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { UIMessage } from "ai";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { jsonResponse } from "@/lib/test-support/fetch-responses";

import { ChatMessageRow } from "./chat-message-row";
import { ChatMarkdownProvider } from "../session/use-chat-markdown-ready";

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const BODY_PATH = "/api/v1/chats/chat-1/messages/reply-1/tool-calls/call-1";
const fetchMock = fn<typeof fetch>();

/** A stored reply whose parts are exactly what the owner history returns. */
function storedReply(parts: ReadonlyArray<object>): UIMessage {
  return {
    id: "reply-1",
    role: "assistant",
    metadata: { seq: 2, usage: { runId: RUN_ID, status: "completed" } },
    // SAFETY: the history response types its parts as opaque objects; this app
    // reads them as UI message parts (`normalizeChatMessagesResponse`).
    parts: [...parts] as UIMessage["parts"],
  };
}

const DEFERRED_BASH = {
  type: "tool-bash",
  toolCallId: "call-1",
  state: "output-available",
  bodyDeferred: true,
  input: { command: "pnpm test" },
  output: {
    status: "success",
    exitCode: 0,
    stdout: "PREVIEW ONLY",
    stderr: "",
  },
};

const FULL_BODY = {
  input: { command: "pnpm test", cwd: "/work/stead" },
  output: {
    status: "success",
    exitCode: 0,
    stdout: "all 1399 tests passed",
    stderr: "",
  },
};

/** The path and query of each request, in order. */
function requests() {
  return fetchMock.mock.calls.map(([input]) => {
    const url = new URL(input instanceof Request ? input.url : String(input));

    return `${url.pathname}${url.search}`;
  });
}

const row = (canvasElement: HTMLElement, name: RegExp) =>
  within(canvasElement).getByRole("button", { name });

/** The row once the lazy markdown chunk, which every reply waits for, loads. */
const loadedRow = (canvasElement: HTMLElement, name: RegExp) =>
  within(canvasElement).findByRole("button", { name }, { timeout: 15_000 });

const meta = {
  title: "Chat/Deferred tool body",
  component: ChatMessageRow,
  tags: ["ai-generated"],
  decorators: [
    (Story) => {
      const [client] = useState(
        () =>
          new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } }),
      );

      return (
        <QueryClientProvider client={client}>
          <ChatMarkdownProvider>
            <Story />
          </ChatMarkdownProvider>
        </QueryClientProvider>
      );
    },
  ],
  beforeEach: () => {
    const originalFetch = globalThis.fetch;
    fetchMock.mockReset();
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse(FULL_BODY)),
    );
    globalThis.fetch = fetchMock;

    return () => {
      globalThis.fetch = originalFetch;
    };
  },
  args: {
    renderKey: "story-reply",
    boundary: null,
    modelBoundary: null,
    isLast: false,
    chatId: "chat-1",
    status: "ready",
    availableModels: [],
    roles: [],
    latestRun: null,
    onForked: fn(),
    onFollowUp: fn(),
    onInspectContext: fn(),
    message: storedReply([DEFERRED_BASH]),
  },
} satisfies Meta<typeof ChatMessageRow>;

export default meta;

type Story = StoryObj<typeof meta>;

// Released by the story once it has seen the loading state.
let answerBody: () => void = () => {};

/**
 * A large tool call arrives with its command only. The row loads its result when
 * the owner opens it, and the shortened result is never shown as the real one.
 *
 * @summary an opened tool row loads its full result
 */
export const LoadsWhenOpened: Story = {
  beforeEach: () => {
    const answered = new Promise<void>((resolve) => {
      answerBody = resolve;
    });

    fetchMock.mockImplementation(async () => {
      await answered;

      return jsonResponse(FULL_BODY);
    });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await loadedRow(canvasElement, /pnpm test/)).toBeVisible();
    await expect(requests()).toEqual([]);

    await userEvent.click(row(canvasElement, /pnpm test/));
    await expect(await canvas.findByLabelText("Loading result")).toBeVisible();
    await expect(canvas.queryByText(/PREVIEW ONLY/)).toBeNull();
    await expect(canvas.queryByText(/Running…/)).toBeNull();
    await expect(requests()).toEqual([`${BODY_PATH}?runId=${RUN_ID}`]);

    answerBody();
    await expect(
      await canvas.findByText(/all 1399 tests passed/),
    ).toBeVisible();
    await expect(canvas.queryByLabelText("Loading result")).toBeNull();

    // Closing and opening again reads the cache.
    await userEvent.click(row(canvasElement, /pnpm test/));
    await waitFor(() =>
      expect(canvas.queryByText(/all 1399 tests passed/)).toBeNull(),
    );
    await userEvent.click(row(canvasElement, /pnpm test/));
    await expect(
      await canvas.findByText(/all 1399 tests passed/),
    ).toBeVisible();
    await expect(requests()).toHaveLength(1);
  },
};

/**
 * When the result cannot load, the row says so and offers another try.
 *
 * @summary a failed load of a tool result can be retried
 */
export const LoadFails: Story = {
  beforeEach: () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ message: "Unavailable" }, 500)),
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await loadedRow(canvasElement, /pnpm test/));
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Couldn't load this result.",
    );
    await expect(canvas.queryByText(/PREVIEW ONLY/)).toBeNull();

    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse(FULL_BODY)),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(
      await canvas.findByText(/all 1399 tests passed/),
    ).toBeVisible();
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

/**
 * A small call arrives whole, so its row opens without a request.
 *
 * @summary a small tool result is already in the history
 */
export const SmallCallNeedsNoRequest: Story = {
  args: {
    message: storedReply([
      { ...DEFERRED_BASH, bodyDeferred: undefined, output: FULL_BODY.output },
    ]),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await loadedRow(canvasElement, /pnpm test/));
    await expect(
      await canvas.findByText(/all 1399 tests passed/),
    ).toBeVisible();
    await expect(requests()).toEqual([]);
  },
};

const LONG = "x".repeat(200);

/** One settled call of each tool: its stored fields, and the fields that the
 *  history leaves in its label. */
const CALLS: ReadonlyArray<{
  tool: string;
  state?: string;
  input: object;
  output?: object | string;
  errorText?: string;
  label: { input?: object; output?: object | string; errorText?: string };
}> = [
  {
    tool: "bash",
    input: { command: "pnpm test", env: { CI: LONG } },
    output: { status: "success", exitCode: 1, stdout: LONG, stderr: "" },
    // A large environment goes; the command and the exit code stay.
    label: {
      input: { command: "pnpm test" },
      output: { status: "success", exitCode: 1, stdout: LONG, stderr: "" },
    },
  },
  {
    tool: "read",
    input: { path: "docs/index.md" },
    output: { status: "success", text: LONG, lines: [LONG] },
    label: {
      input: { path: "docs/index.md" },
      output: { status: "success", text: LONG },
    },
  },
  {
    tool: "edit",
    input: { path: "src/a.ts", oldText: LONG + LONG, newText: LONG + LONG },
    output: { status: "success" },
    label: {
      input: { path: "src/a.ts", oldText: LONG, newText: LONG },
      output: { status: "success" },
    },
  },
  {
    tool: "write",
    input: { path: "src/b.ts", content: LONG },
    output: { status: "success" },
    label: {
      input: { path: "src/b.ts", content: LONG },
      output: { status: "success" },
    },
  },
  {
    tool: "grep",
    input: { patterns: ["token", "secret"] },
    output: { status: "success", content: LONG },
    label: {
      input: { patterns: ["token", "secret"] },
      output: { status: "success", content: LONG },
    },
  },
  {
    tool: "search",
    input: { query: "history paging", scopes: ["chat://"] },
    output: { status: "success", results: [{ text: LONG }] },
    label: {
      input: { query: "history paging", scopes: ["chat://"] },
      output: { status: "success" },
    },
  },
  {
    tool: "web_search",
    input: { query: "content visibility" },
    output: { status: "success", results: [{ title: LONG }] },
    label: {
      input: { query: "content visibility" },
      output: { status: "success" },
    },
  },
  {
    tool: "knowledge_search",
    input: { query: "runbook" },
    output: { status: "success", results: [{ excerpt: LONG }] },
    label: { input: { query: "runbook" }, output: { status: "success" } },
  },
  {
    tool: "search_conversations",
    input: { mode: "content", query: "deploy" },
    output: { status: "success", results: [{ excerpt: LONG }] },
    label: {
      input: { mode: "content", query: "deploy" },
      output: { status: "success" },
    },
  },
  {
    tool: "conversation_read",
    input: { chatId: "chat-9", messageSeq: 4 },
    output: { status: "success", role: "user", content: LONG },
    label: {
      input: { chatId: "chat-9", messageSeq: 4 },
      output: { status: "success", role: "user" },
    },
  },
  {
    tool: "wait",
    input: { jobs: ["job://bash-1", "job://bash-2"], timeoutMs: 1000 },
    output: { status: "success", jobs: [{ job: "job://bash-1" }] },
    label: {
      input: { jobs: ["job://bash-1", "job://bash-2"], timeoutMs: 1000 },
      output: { status: "success" },
    },
  },
  {
    tool: "stop",
    input: { jobs: ["job://bash-3"] },
    output: { status: "success", jobs: [{ job: "job://bash-3" }] },
    label: {
      input: { jobs: ["job://bash-3"] },
      output: { status: "success" },
    },
  },
  {
    tool: "enter_workspace",
    input: { path: "/work/stead" },
    output: { status: "success", root: "/work/stead", tools: [LONG] },
    label: {
      input: { path: "/work/stead" },
      output: { status: "success", root: "/work/stead" },
    },
  },
  {
    tool: "exit_workspace",
    input: {},
    output: { status: "success", previousRoot: "/work/stead", tools: [LONG] },
    label: {
      input: {},
      output: { status: "success", previousRoot: "/work/stead" },
    },
  },
  {
    tool: "mcp__linear__create_issue",
    input: { title: "Bound the history", body: { text: LONG } },
    output: { content: [{ type: "text", text: LONG }] },
    label: { input: { title: "Bound the history" }, output: {} },
  },
  {
    tool: "report",
    state: "output-error",
    input: { note: "failed" },
    errorText: LONG + LONG,
    label: { input: { note: "failed" }, errorText: LONG },
  },
];

/** The full call and its label as two replies, so each keeps its own rows. */
function callParts(form: "full" | "label") {
  return CALLS.flatMap(
    ({ tool, state, input, output, errorText, label }, at) => [
      {
        type: `tool-${tool}`,
        toolCallId: `call-${at}`,
        state: state ?? "output-available",
        ...(form === "full"
          ? { input, output, errorText }
          : { bodyDeferred: true, ...label }),
      },
      // Text between the calls keeps each one a row of its own.
      { type: "text", text: `After ${tool}.` },
    ],
  );
}

/**
 * The closed row of every tool reads the same from a label as from the full
 * call, so a Chat looks the same before any body loads.
 *
 * @summary a closed row looks the same from a label and from the full call
 */
export const ClosedRowsMatchTheFullCalls: Story = {
  render: (args) => (
    <>
      <div data-testid="full">
        <ChatMessageRow
          {...args}
          renderKey="full"
          message={storedReply(callParts("full"))}
        />
      </div>
      <div data-testid="label">
        <ChatMessageRow
          {...args}
          renderKey="label"
          message={storedReply(callParts("label"))}
        />
      </div>
    </>
  ),
  play: async ({ canvas }) => {
    const rows = (testId: string) =>
      [
        ...canvas
          .getByTestId(testId)
          .querySelectorAll('[data-slot="trace-collapsible-trigger"]'),
      ].map((trigger) => trigger.textContent);

    await waitFor(() => expect(rows("full")).toHaveLength(CALLS.length), {
      timeout: 15_000,
    });
    await expect(rows("label")).toEqual(rows("full"));
    // Not vacuous: the rows name what each call acted on.
    await expect(rows("label").join("\n")).toMatch(
      /exited with code 1[\s\S]*src\/a\.ts[\s\S]*Bound the history/,
    );
    await expect(requests()).toEqual([]);
  },
};

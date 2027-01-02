// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";

import {
  jsonResponse,
  requestFromCall,
  stubFetch,
} from "../../test-support/fetch-stub";
import { wrapperWithClient } from "../../test-support/query-client";
import { useSkillMentionsQuery, type SkillMentionChat } from "./queries";

let fetchMock: Mock<typeof fetch>;

beforeEach(() => {
  fetchMock = stubFetch();
  fetchMock.mockImplementation(async () =>
    jsonResponse({ items: [], complete: true }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Props = { chat: SkillMentionChat | null; mentioning: boolean };

const CHAT: SkillMentionChat = { chatId: "c1", workspaceGeneration: 1 };

// The defaults of the library: a query that relied on the app's would retry.
function render(initialProps: Props) {
  return renderHook(
    ({ chat, mentioning }: Props) => useSkillMentionsQuery(chat, mentioning),
    { wrapper: wrapperWithClient(new QueryClient()), initialProps },
  );
}

type Rendered = ReturnType<typeof render>;

/** Leaves the mention and starts the next one. */
function mentionAgain({ rerender }: Rendered, chat: SkillMentionChat | null) {
  rerender({ chat, mentioning: false });
  rerender({ chat, mentioning: true });
}

it("reads nothing before a mention, and the skills of the Chat in one", async () => {
  const view = render({ chat: CHAT, mentioning: false });
  expect(view.result.current.fetchStatus).toBe("idle");
  expect(fetchMock).not.toHaveBeenCalled();

  view.rerender({ chat: CHAT, mentioning: true });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  const { pathname, search } = new URL(requestFromCall(fetchMock).url);
  expect(`${pathname}${search}`).toBe("/api/v1/skills/mentions?chatId=c1");
});

it("names no Chat before one is stored", async () => {
  const view = render({ chat: null, mentioning: true });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  expect(new URL(requestFromCall(fetchMock).url).search).toBe("");
});

it("reads again only after a minute", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const view = render({ chat: CHAT, mentioning: true });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));

  vi.setSystemTime(Date.now() + 59_000);
  mentionAgain(view, CHAT);
  expect(view.result.current.fetchStatus).toBe("idle");
  expect(fetchMock).toHaveBeenCalledTimes(1);

  vi.setSystemTime(Date.now() + 2000);
  mentionAgain(view, CHAT);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
});

it("does not retry an error, and reads again at the next mention", async () => {
  fetchMock.mockImplementation(async () => jsonResponse({}, 429));
  const view = render({ chat: CHAT, mentioning: true });
  await waitFor(() => expect(view.result.current.isError).toBe(true));
  expect(fetchMock).toHaveBeenCalledTimes(1);

  mentionAgain(view, CHAT);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
});

it("drops the skills of an earlier Workspace", async () => {
  const view = render({ chat: CHAT, mentioning: true });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));

  view.rerender({
    chat: { ...CHAT, workspaceGeneration: 2 },
    mentioning: true,
  });
  expect(view.result.current.data).toBeUndefined();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
});

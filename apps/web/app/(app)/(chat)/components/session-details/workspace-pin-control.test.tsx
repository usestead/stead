// @vitest-environment jsdom

// jsdom, not a story: the assertion needs server HTML and hydrateRoot, and a
// story renders on the client only.

import { act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";

import { chatQueryKeys, type ChatResponse } from "@/lib/services/chat/queries";

import { ChatWorkspacePinControl } from "./workspace-pin-control";

const hosts: Array<HTMLElement> = [];

afterEach(() => {
  for (const host of hosts.splice(0)) host.remove();
});

const chat: ChatResponse = {
  id: "chat-1",
  title: "Pinned Workspace",
  visibility: "private",
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
  modelSelection: null,
  projectId: null,
  workspace: { root: "/srv/repo", pin: null },
  workspaceGeneration: 1,
  spawnedByChatId: null,
  archivedAt: null,
};

it("keeps the pin disabled in the server HTML until hydration (#2382)", () => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(chatQueryKeys.infinite({ pinned: "exclude" }), {
    pages: [[chat]],
    pageParams: [undefined],
  });

  const view = (
    <QueryClientProvider client={queryClient}>
      <ChatWorkspacePinControl chatId={chat.id} />
    </QueryClientProvider>
  );

  const host = document.createElement("div");
  // safe-html: renderToString of this file's constant view.
  host.innerHTML = renderToString(view);
  document.body.append(host);
  hosts.push(host);
  const button = host.querySelector("button");

  // A click before hydration would only focus the button and be lost.
  expect(button?.getAttribute("aria-label")).toBe("Pin Workspace");
  expect(button?.disabled).toBe(true);

  act(() => {
    hydrateRoot(host, view);
  });

  expect(host.querySelector("button")).toBe(button);
  expect(button?.disabled).toBe(false);
});

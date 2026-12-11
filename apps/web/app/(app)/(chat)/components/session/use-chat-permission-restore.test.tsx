// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { UIMessage } from "ai";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { ChatProvider, useChatContext } from "@/contexts/chat-context";
import { permissionModesQueryKey } from "@/lib/services/permission-modes/queries";

import { useChatPermissionRestore } from "./use-chat-engine";

const CHAT_ID = "chat-1";

// The last turn ran in bypass, and the operator still offers it.
const HISTORY: Array<UIMessage> = [
  {
    id: "m1",
    role: "assistant",
    parts: [{ type: "text", text: "done" }],
    metadata: { usage: { modelId: "model", permissionMode: "bypass" } },
  },
];

function restoredMode() {
  const client = new QueryClient();
  client.setQueryData(permissionModesQueryKey, {
    modes: [{ value: "default" }, { value: "bypass" }],
  });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ChatProvider>{children}</ChatProvider>
    </QueryClientProvider>
  );

  return renderHook(
    () => {
      // The latest view a hard load hydrates, before the hash is read.
      useChatPermissionRestore({
        chatId: CHAT_ID,
        chatMessages: HISTORY,
        initialChatExists: true,
        mountedAfterTargetSend: false,
        targetSeq: null,
      });

      return useChatContext().getPermissionMode(CHAT_ID);
    },
    { wrapper },
  ).result;
}

describe("useChatPermissionRestore", () => {
  afterEach(() => {
    cleanup();
    window.history.replaceState(null, "", "/");
  });

  it("restores the last turn's mode on an ordinary address", async () => {
    window.history.replaceState(null, "", `/chat/${CHAT_ID}`);
    const result = restoredMode();

    await waitFor(() => expect(result.current).toBe("bypass"));
  });

  it("restores nothing while the address names a message", async () => {
    window.history.replaceState(null, "", `/chat/${CHAT_ID}#msg-3`);
    const result = restoredMode();

    // Give the restore effect its chance to run.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current).toBe("default");
  });
});

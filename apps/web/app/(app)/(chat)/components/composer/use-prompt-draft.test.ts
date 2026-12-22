// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useConversationPromptDraft, usePromptDraft } from "./use-prompt-draft";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("usePromptDraft", () => {
  it("restores exact text on remount and keeps New Chat, Chats, and Projects separate", () => {
    const save = (scope: string, text: string) => {
      const { result, unmount } = renderHook(() =>
        usePromptDraft(scope, "alice"),
      );

      act(() => result.current[1](text));
      unmount();
    };

    save("new", "draft\n");
    save("chat:a", "chat a draft");
    save("project:a", "project a draft");

    const { result, rerender } = renderHook(
      (scope: string) => usePromptDraft(scope, "alice"),
      {
        initialProps: "new",
      },
    );

    expect(result.current[0]).toBe("draft\n");
    rerender("chat:a");
    expect(result.current[0]).toBe("chat a draft");
    rerender("chat:b");
    expect(result.current[0]).toBe("");
    rerender("project:a");
    expect(result.current[0]).toBe("project a draft");
    rerender("new");
    expect(result.current[0]).toBe("draft\n");
  });

  it("does not reveal the previous owner's draft or load it when signed out", () => {
    const { result, rerender } = renderHook<
      ReturnType<typeof usePromptDraft>,
      { owner: string | undefined }
    >(({ owner }) => usePromptDraft("new", owner), {
      initialProps: { owner: "alice" },
    });

    act(() => result.current[1]("alice's private draft"));

    rerender({ owner: undefined });
    expect(result.current[0]).toBe("");
    rerender({ owner: "bob" });
    expect(result.current[0]).toBe("");
    act(() => result.current[1]("bob's draft"));
    rerender({ owner: "alice" });
    expect(result.current[0]).toBe("alice's private draft");
  });

  it("removes a cleared draft and supports functional updates", () => {
    const { result, unmount } = renderHook(() =>
      usePromptDraft("new", "alice"),
    );

    act(() => result.current[1]("send me"));
    act(() => result.current[1]((current) => `${current}!`));
    expect(result.current[0]).toBe("send me!");
    act(() => result.current[1](""));
    expect(localStorage.length).toBe(0);
    unmount();
    expect(
      renderHook(() => usePromptDraft("new", "alice")).result.current[0],
    ).toBe("");
  });

  it("lets the composer keep editing when storage is disabled", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException();
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException();
    });
    const { result } = renderHook(() => usePromptDraft("new", "alice"));
    act(() => result.current[1]("keep typing"));
    expect(result.current[0]).toBe("keep typing");
  });
});

describe("draft admission", () => {
  it("keeps submitted text on disk until the server accepts it", () => {
    const { result } = renderHook(() => usePromptDraft("new", "alice"));
    act(() => result.current[1]("pending"));
    const submitted = result.current[2].capture("pending");
    act(submitted.hide);
    expect(result.current[0]).toBe("");
    const key = "stead:prompt-draft:v1:alice:new";
    expect(localStorage.getItem(key)).toMatch(/\npending$/);
    act(submitted.retire);
    expect(localStorage.getItem(key)).toBeNull();

    const other = renderHook(() => usePromptDraft("new", "alice"));
    act(() => other.result.current[1]("pending"));
    expect(result.current[0]).toBe("pending");
  });

  it("keeps a second write with identical text when the first is accepted", () => {
    const draft = renderHook(() => usePromptDraft("new", "alice"));
    const other = renderHook(() => usePromptDraft("new", "alice"));

    act(() => draft.result.current[1]("same text"));
    const submitted = draft.result.current[2].capture("same text");
    act(submitted.hide);
    act(() => other.result.current[1]("same text"));
    expect(draft.result.current[0]).toBe("same text");
    act(submitted.retire);
    expect(draft.result.current[0]).toBe("same text");
  });

  it("retires the saved version superseded by a submitted fallback", () => {
    const { result } = renderHook(() => usePromptDraft("new", "alice"));
    act(() => result.current[1]("saved before editing"));

    const storage = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      });

    act(() => result.current[1]("accepted edit"));
    const submitted = result.current[2].capture("accepted edit");
    act(submitted.hide);
    storage.mockRestore();
    act(submitted.retire);
    expect(result.current[0]).toBe("");
    expect(localStorage.getItem("stead:prompt-draft:v1:alice:new")).toBeNull();
  });

  it("does not erase another tab's saved text when retiring the fallback", () => {
    const draft = renderHook(() => usePromptDraft("new", "alice"));
    const other = renderHook(() => usePromptDraft("new", "alice"));

    const storage = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      });

    act(() => draft.result.current[1]("only in memory"));
    storage.mockRestore();
    act(() => other.result.current[1]("durable newer text"));
    act(draft.result.current[2].capture("only in memory").retire);
    expect(other.result.current[0]).toBe("durable newer text");
    expect(draft.result.current[0]).toBe("durable newer text");
  });
});

describe("useConversationPromptDraft", () => {
  it("moves text typed during admission into the accepted Chat only", () => {
    const { result, rerender } = renderHook(
      (accepted: boolean) =>
        useConversationPromptDraft({ chatId: "a", accepted, ownerId: "alice" }),
      { initialProps: false },
    );

    act(() => result.current[1]("prompt after my send"));

    rerender(true);
    expect(result.current[0]).toBe("prompt after my send");
    expect(
      renderHook(() => usePromptDraft("chat:a", "alice")).result.current[0],
    ).toBe("prompt after my send");
    expect(
      renderHook(() => usePromptDraft("new", "alice")).result.current[0],
    ).toBe("");
  });

  it("retains the saved New Chat text when the destination write fails", () => {
    const { result, rerender } = renderHook(
      (accepted: boolean) =>
        useConversationPromptDraft({ chatId: "a", accepted, ownerId: "alice" }),
      { initialProps: false },
    );

    act(() => result.current[1]("my durable prompt"));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    rerender(true);
    expect(result.current[0]).toBe("my durable prompt");
    expect(
      renderHook(() => usePromptDraft("new", "alice")).result.current[0],
    ).toBe("my durable prompt");
  });

  it("retires the retained source after the accepted Chat sends it", () => {
    const { result, rerender } = renderHook(
      (accepted: boolean) =>
        useConversationPromptDraft({ chatId: "a", accepted, ownerId: "alice" }),
      { initialProps: false },
    );

    act(() => result.current[1]("retained prompt"));

    const storage = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      });

    rerender(true);
    expect(result.current[0]).toBe("retained prompt");
    storage.mockRestore();
    act(result.current[2].capture("retained prompt").retire);
    expect(
      renderHook(() => usePromptDraft("new", "alice")).result.current[0],
    ).toBe("");
  });

  it("does not consume another New Chat draft while opening a Chat", () => {
    const { result } = renderHook(() => usePromptDraft("new", "alice"));
    act(() => result.current[1]("unrelated New Chat draft"));

    const opened = renderHook(() =>
      useConversationPromptDraft({
        chatId: "a",
        accepted: true,
        ownerId: "alice",
      }),
    );

    expect(opened.result.current[0]).toBe("");
    expect(result.current[0]).toBe("unrelated New Chat draft");
  });

  it("keeps typed text when a page script mirrors storage events", () => {
    // TanStack Query Devtools does this: an event with no new value reads as
    // a removal in another tab, so it removes the key here too.
    const mirror = (event: StorageEvent) => {
      if (event.key !== null && event.newValue === null) {
        localStorage.removeItem(event.key);
      }
    };

    window.addEventListener("storage", mirror);

    const { result } = renderHook(() => usePromptDraft("mirrored", "alice"));

    act(() => result.current[1]("typed"));
    window.removeEventListener("storage", mirror);

    expect(result.current[0]).toBe("typed");
  });
});

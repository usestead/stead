// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHAT_SCROLLER_SELECTOR,
  PREHYDRATION_PIN_SCRIPT,
} from "./prehydration-pin";

describe("PREHYDRATION_PIN_SCRIPT", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    delete window.__steadChatPinStop;
    delete window.__steadChatPinEscaped;
  });

  afterEach(() => {
    window.__steadChatPinStop?.();
    delete window.__steadChatPinStop;
    delete window.__steadChatPinEscaped;
    vi.useRealTimers();
  });

  function mountScroller() {
    const log = document.createElement("div");
    log.setAttribute("role", "log");
    const scroller = document.createElement("div");
    Object.defineProperty(scroller, "scrollHeight", { value: 2000 });
    Object.defineProperty(scroller, "scrollTop", {
      value: 0,
      writable: true,
      configurable: true,
    });
    log.append(scroller);
    document.body.append(log);

    return scroller;
  }

  function runScript() {
    // The shipped inline script string is the unit under test: it is compiled
    // and executed as-is, in this realm, so every assertion below observes the
    // exact text that ships (a `<script>` element would run it in jsdom's own
    // realm, whose `window` the test cannot observe).
    new Function(PREHYDRATION_PIN_SCRIPT)();
  }

  it("sets __steadChatPinEscaped when the reader wheels before hydration", () => {
    mountScroller();
    runScript();

    expect(window.__steadChatPinEscaped).toBeUndefined();
    window.dispatchEvent(new Event("wheel", { bubbles: true }));
    expect(window.__steadChatPinEscaped).toBe(true);
  });

  it("does not set __steadChatPinEscaped when React retires the pin", () => {
    mountScroller();
    runScript();

    window.__steadChatPinStop?.();
    expect(window.__steadChatPinEscaped).toBeUndefined();
  });

  it("escapes on scroll keys, not composer typing", () => {
    mountScroller();
    runScript();

    const textarea = document.createElement("textarea");
    document.body.append(textarea);
    textarea.dispatchEvent(
      new KeyboardEvent("keydown", { key: "a", bubbles: true }),
    );
    expect(window.__steadChatPinEscaped).toBeUndefined();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
    );
    expect(window.__steadChatPinEscaped).toBe(true);
  });

  it("pins the scroller matching CHAT_SCROLLER_SELECTOR until stopped", async () => {
    const scroller = mountScroller();
    runScript();

    expect(document.querySelector(CHAT_SCROLLER_SELECTOR)).toBe(scroller);
    expect(scroller.scrollTop).toBe(2000);

    // Positive: a mutation before escape re-pins.
    scroller.scrollTop = 50;
    document.body.append(document.createElement("div"));
    await Promise.resolve();
    expect(scroller.scrollTop).toBe(2000);

    scroller.scrollTop = 100;
    window.dispatchEvent(new Event("wheel", { bubbles: true }));
    // A later mutation must not re-pin after user escape.
    document.body.append(document.createElement("div"));
    await Promise.resolve();
    expect(scroller.scrollTop).toBe(100);
  });

  it.each(["#msg-1", "#msg-42", "#msg-9007199254740991"])(
    "leaves a %s address to the message target",
    async (hash) => {
      window.history.replaceState(null, "", `/chat/c${hash}`);
      const scroller = mountScroller();
      runScript();

      document.body.append(document.createElement("div"));
      await Promise.resolve();
      expect(scroller.scrollTop).toBe(0);
      window.history.replaceState(null, "", "/");
    },
  );

  it.each(["#msg-0", "#msg-x", "#other", "#msg-9007199254740992"])(
    "still pins on a %s address",
    (hash) => {
      window.history.replaceState(null, "", `/chat/c${hash}`);
      const scroller = mountScroller();
      runScript();

      expect(scroller.scrollTop).toBe(2000);
      window.history.replaceState(null, "", "/");
    },
  );

  it("empties the server transcript on a message-target address, also as it streams in", async () => {
    window.history.replaceState(null, "", "/chat/c#msg-3");
    const first = document.createElement("div");
    first.setAttribute("data-held-transcript", "");
    first.innerHTML = "<p id='msg-1'>newest window</p>";
    document.body.append(first);
    runScript();

    expect(first.childElementCount).toBe(0);

    const later = document.createElement("div");
    later.setAttribute("data-held-transcript", "");
    later.innerHTML = "<p id='msg-2'>streamed later</p>";
    document.body.append(later);
    await Promise.resolve();

    expect(later.childElementCount).toBe(0);
    expect(document.querySelector("#msg-1, #msg-2")).toBeNull();
    window.history.replaceState(null, "", "/");
  });

  it("leaves the server transcript alone on an ordinary address", () => {
    window.history.replaceState(null, "", "/chat/c");
    const held = document.createElement("div");
    held.setAttribute("data-held-transcript", "");
    held.innerHTML = "<p>newest window</p>";
    document.body.append(held);
    runScript();

    expect(held.childElementCount).toBe(1);
    window.history.replaceState(null, "", "/");
  });
});

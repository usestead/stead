// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useAutoResizeTextarea } from "./use-autoresize-textarea.js";

// jsdom has no layout: every textarea reports this as its content height.
let contentHeight = 0;

const original = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollHeight",
);

Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
  configurable: true,
  get: () => animatedHeight ?? contentHeight,
});

// jsdom has no Web Animations API. This stub models the one fact the hook
// depends on: an in-flight height animation overrides the inline height, so
// the `auto` collapse measures the animated height until it is cancelled.
let animatedHeight: number | null = null;

Object.defineProperty(HTMLElement.prototype, "getAnimations", {
  configurable: true,
  value: () =>
    animatedHeight === null
      ? []
      : [
          {
            cancel: () => {
              animatedHeight = null;
            },
          },
        ],
});

function Probe({ value, fixed }: { value?: string; fixed?: number }) {
  const ref = useAutoResizeTextarea({
    minHeight: fixed ?? 48,
    maxHeight: fixed ?? 164,
    value,
  });

  return createElement("textarea", { ref, value, readOnly: true });
}

describe("useAutoResizeTextarea", () => {
  afterEach(() => {
    if (original) {
      Object.defineProperty(
        HTMLTextAreaElement.prototype,
        "scrollHeight",
        original,
      );
    }
  });

  it("measures once per controlled edit, even after the input frame", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement("div");
    const root = createRoot(host);

    const reads = vi.spyOn(
      HTMLTextAreaElement.prototype,
      "scrollHeight",
      "get",
    );

    try {
      contentHeight = 20;
      act(() => root.render(createElement(Probe, { value: "" })));
      const textarea = host.querySelector("textarea");

      if (!textarea) throw new Error("Missing textarea");
      expect.soft(reads).toHaveBeenCalledTimes(1);
      reads.mockClear();
      contentHeight = 100;
      textarea.dispatchEvent(new Event("input"));
      act(() => root.render(createElement(Probe, { value: "long draft" })));
      expect(textarea.style.height).toBe("100px");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(reads).toHaveBeenCalledTimes(1);
    } finally {
      reads.mockRestore();
      act(() => root.unmount());
    }
  });

  it("uses the expanded height without measuring the draft", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement("div");
    const root = createRoot(host);

    const reads = vi.spyOn(
      HTMLTextAreaElement.prototype,
      "scrollHeight",
      "get",
    );

    try {
      act(() =>
        root.render(createElement(Probe, { value: "draft", fixed: 320 })),
      );
      expect(host.querySelector("textarea")?.style.height).toBe("320px");
      expect(reads).not.toHaveBeenCalled();
    } finally {
      reads.mockRestore();
      act(() => root.unmount());
    }
  });

  it("fits uncontrolled input and window changes together and cancels on unmount", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(createElement(Probe, {})));
    const textarea = host.querySelector("textarea");

    if (!textarea) throw new Error("Missing textarea");
    const reads = vi.spyOn(textarea, "scrollHeight", "get");
    contentHeight = 200;
    textarea.dispatchEvent(new Event("input"));
    window.dispatchEvent(new Event("resize"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(textarea.style.height).toBe("164px");
    expect(reads).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("resize"));
    act(() => root.unmount());
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
  });

  it("shrinks when the controlled value is cleared from code", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement("div");
    const root = createRoot(host);

    contentHeight = 120;
    act(() => root.render(createElement(Probe, { value: "long message" })));

    const textarea = host.querySelector("textarea");

    expect(textarea?.style.height).toBe("120px");

    // A send clears the value without an input event.
    contentHeight = 20;
    act(() => root.render(createElement(Probe, { value: "" })));

    expect(textarea?.style.height).toBe("48px");
    act(() => root.unmount());
  });

  it("measures the content, not a running height animation", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement("div");
    const root = createRoot(host);

    contentHeight = 20;
    act(() => root.render(createElement(Probe, { value: "one line" })));

    const textarea = host.querySelector("textarea");

    // A collapse started mid-animation: the field still reads the animated
    // height, above `maxHeight`, while its content needs one line.
    animatedHeight = 300;
    act(() => root.render(createElement(Probe, { value: "" })));

    expect(textarea?.style.height).toBe("48px");
    animatedHeight = null;
    act(() => root.unmount());
  });
});

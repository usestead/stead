import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { vi } from "vitest";

import * as machinesQueries from "@/lib/services/machines/queries";

import { AppShellFrame } from "./app-shell-frame";

const meta = {
  component: AppShellFrame,
  parameters: { layout: "fullscreen" },
  args: { children: <main>Chat content</main> },
  beforeEach: () => {
    vi.mocked(machinesQueries.useMachinesQuery, {
      partial: true,
    }).mockReturnValue({ data: [] });
  },
} satisfies Meta<typeof AppShellFrame>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A phone's keyboard changes the visual viewport with no layout resize.
 * @summary The shell follows keyboard height but does not fit pinch zoom.
 */
export const FitsTouchViewport: Story = {
  tags: ["ai-generated"],
  args: {
    children: (
      <div className="flex flex-1 flex-col">
        <div className="flex-1" />
        <textarea aria-label="Draft" className="shrink-0" />
      </div>
    ),
  },
  beforeEach: () => {
    const matchMedia = window.matchMedia.bind(window);

    const media = vi
      .spyOn(window, "matchMedia")
      .mockImplementation((query) =>
        matchMedia(query === "(any-pointer: coarse)" ? "all" : query),
      );

    return () => media.mockRestore();
  },
  play: async ({ canvasElement }) => {
    const viewport = window.visualViewport;

    const shell = canvasElement.querySelector<HTMLElement>(
      "[data-mobile-shell]",
    );

    if (!viewport || !shell)
      throw new Error("Expected a shell with a visual viewport");

    const input = canvasElement.querySelector("textarea");

    if (!input) throw new Error("Expected a composer field");

    shell.style.setProperty("--stead-safe-area-bottom", "34px");

    const layout = vi
      .spyOn(document.documentElement, "clientHeight", "get")
      .mockReturnValue(800);

    const height = vi.spyOn(viewport, "height", "get").mockReturnValue(360);
    const top = vi.spyOn(viewport, "offsetTop", "get").mockReturnValue(120);
    const scale = vi.spyOn(viewport, "scale", "get").mockReturnValue(1);

    try {
      for (let i = 0; i < 20; i++) {
        height.mockReturnValue(380 - i);
        viewport.dispatchEvent(new Event("resize"));
        viewport.dispatchEvent(new Event("scroll"));
      }

      height.mockReturnValue(360);
      viewport.dispatchEvent(new Event("resize"));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await expect(layout).toHaveBeenCalledTimes(1);
      await waitFor(() =>
        expect(shell.getBoundingClientRect().height).toBe(360),
      );
      await expect(shell.getBoundingClientRect().bottom).toBe(480);
      await expect(getComputedStyle(shell).paddingBottom).toBe("0px");
      await expect(getComputedStyle(shell).transitionProperty).not.toContain(
        "height",
      );
      top.mockReturnValue(180);
      viewport.dispatchEvent(new Event("scroll"));
      await waitFor(() =>
        expect(shell.getBoundingClientRect().bottom).toBe(540),
      );
      height.mockReturnValue(800);
      top.mockReturnValue(0);
      viewport.dispatchEvent(new Event("resize"));
      await waitFor(() =>
        expect(shell.getBoundingClientRect().bottom).toBe(800),
      );
      await expect(getComputedStyle(shell).paddingBottom).toBe("34px");
      scale.mockReturnValue(2);
      viewport.dispatchEvent(new Event("resize"));
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await expect(
        shell.style.getPropertyValue("--stead-viewport-height"),
      ).toBe("");
      await expect(shell).not.toHaveAttribute("data-fit-viewport");
    } finally {
      shell.style.removeProperty("--stead-safe-area-bottom");
      scale.mockRestore();
      top.mockRestore();
      layout.mockRestore();
      height.mockRestore();
    }
  },
};

function LeavingShell() {
  const [visible, setVisible] = useState(true);

  return visible ? (
    <AppShellFrame>
      <button
        type="button"
        onClick={() => {
          window.visualViewport?.dispatchEvent(new Event("resize"));
          setVisible(false);
        }}
      >
        Leave shell
      </button>
    </AppShellFrame>
  ) : (
    <main>Signed out</main>
  );
}

/** Leaving the signed-in layout cancels a queued keyboard update. */
export const CancelsPendingFit: Story = {
  tags: ["ai-generated"],
  render: () => <LeavingShell />,
  play: async ({ canvas }) => {
    const leave = canvas.getByRole("button", { name: "Leave shell" });
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    const request = vi.spyOn(window, "requestAnimationFrame");

    try {
      leave.click();
      const frame = request.mock.results[0]?.value;
      await expect(frame).toBeDefined();
      await canvas.findByText("Signed out");
      await expect(cancel).toHaveBeenCalledWith(frame);
    } finally {
      request.mockRestore();
      cancel.mockRestore();
    }
  },
};

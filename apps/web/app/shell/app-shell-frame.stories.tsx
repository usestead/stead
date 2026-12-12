import type { Meta, StoryObj } from "@storybook/nextjs-vite";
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
      <div
        data-new-chat-composer
        className="flex flex-1 flex-col justify-center"
      >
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

    const placement = input?.parentElement;

    if (!input || !placement) throw new Error("Expected a composer field");

    const layout = vi
      .spyOn(document.documentElement, "clientHeight", "get")
      .mockReturnValue(800);

    const height = vi.spyOn(viewport, "height", "get").mockReturnValue(360);
    const top = vi.spyOn(viewport, "offsetTop", "get").mockReturnValue(120);
    const scale = vi.spyOn(viewport, "scale", "get").mockReturnValue(1);

    try {
      viewport.dispatchEvent(new Event("resize"));
      await waitFor(() =>
        expect(shell.getBoundingClientRect().height).toBe(360),
      );
      await expect(shell.getBoundingClientRect().bottom).toBe(480);
      await expect(input.getBoundingClientRect().bottom).toBeLessThan(450);
      input.focus({ preventScroll: true });

      const gap =
        placement.getBoundingClientRect().bottom -
        input.getBoundingClientRect().bottom;

      await expect(gap).toBeLessThanOrEqual(6);
      top.mockReturnValue(180);
      viewport.dispatchEvent(new Event("scroll"));
      await expect(shell.getBoundingClientRect().bottom).toBe(540);
      scale.mockReturnValue(2);
      viewport.dispatchEvent(new Event("resize"));
      await expect(
        shell.style.getPropertyValue("--stead-viewport-height"),
      ).toBe("");
      await expect(shell).not.toHaveAttribute("data-fit-viewport");
    } finally {
      scale.mockRestore();
      top.mockRestore();
      layout.mockRestore();
      height.mockRestore();
    }
  },
};

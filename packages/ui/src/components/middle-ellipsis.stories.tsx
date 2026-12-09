import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";

import { MiddleEllipsis } from "./middle-ellipsis.js";

const PATH = "/home/leo/projects/stead/apps/web/components/checkout-row.tsx";

const meta = {
  component: MiddleEllipsis,
  tags: ["autodocs"],
  parameters: { layout: "centered" },
  args: { text: PATH },
  decorators: [
    (Story) => (
      <div className="w-56 font-mono text-xs">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof MiddleEllipsis>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The visible pieces of the line: head and tail, or the whole short text. */
function visibleParts(canvasElement: HTMLElement) {
  return Array.from(
    canvasElement.querySelectorAll<HTMLElement>(
      "[data-slot=middle-ellipsis] > span",
    ),
  );
}

/**
 * A path wider than its box gives way in the middle; its file name stays
 * whole at the end, and the DOM still holds the whole path once.
 *
 * @summary a long path cut in the middle, file name kept
 */
export const Path: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const [head, tail] = visibleParts(canvasElement);

    await expect(head!.parentElement!.textContent).toBe(PATH);
    await expect(tail).toHaveTextContent("/checkout-row.tsx");
    await expect(tail!.scrollWidth).toBeLessThanOrEqual(tail!.clientWidth);
    await expect(head!.scrollWidth).toBeGreaterThan(head!.clientWidth);
  },
};

/**
 * A branch whose last segment is long keeps its last characters instead.
 *
 * @summary a long branch name cut in the middle
 */
export const Branch: Story = {
  tags: ["ai-generated"],
  args: { text: "feat/retire-the-grep-tool-after-unified-search-ships" },
};

/**
 * A box narrower than the tail keeps room for the head's ellipsis and cuts
 * the tail at its end, so the line never spills out of its box.
 *
 * @summary a box narrower than the file name
 */
export const Narrow: Story = {
  tags: ["ai-generated"],
  decorators: [
    (Story) => (
      <div className="w-16">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const [head, tail] = visibleParts(canvasElement);
    const line = head!.parentElement!;

    await expect(head!.clientWidth).toBeGreaterThan(0);
    await expect(tail!.scrollWidth).toBeGreaterThan(tail!.clientWidth);
    await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
  },
};

/**
 * Text that fits shows whole, with no ellipsis.
 *
 * @summary short text left untouched
 */
export const Fits: Story = {
  tags: ["ai-generated"],
  args: { text: "main" },
  play: async ({ canvasElement }) => {
    const parts = visibleParts(canvasElement);

    await expect(parts).toHaveLength(1);
    await expect(parts[0]).toHaveTextContent(/^main$/u);
    await expect(parts[0]!.scrollWidth).toBeLessThanOrEqual(
      parts[0]!.clientWidth,
    );
  },
};

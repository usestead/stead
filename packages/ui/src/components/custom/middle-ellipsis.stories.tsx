import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, waitFor } from "storybook/test";

import { MiddleEllipsis } from "./middle-ellipsis.js";

const PATH = "/home/leo/projects/stead/apps/web/components/checkout-row.tsx";

const meta = {
  component: MiddleEllipsis,
  tags: ["autodocs"],
  parameters: { layout: "centered" },
  args: { text: PATH, kind: "path" },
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

/** The line's shortened form, once it has been fitted to its box. */
async function fittedLine(canvasElement: HTMLElement) {
  const line = canvasElement.querySelector<HTMLElement>(
    "[data-slot=middle-ellipsis]",
  )!;

  await waitFor(() =>
    expect(line.querySelector("[aria-hidden=true]")).toHaveTextContent("…"),
  );

  const shown = line.querySelector<HTMLElement>("[aria-hidden=true]")!;

  // One string that fits: no CSS ellipsis, so no gap beside the cut.
  await expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth);

  return shown;
}

/**
 * Use for a path that may not fit its line: when it is wider than its box, it
 * drops whole folders after its root and keeps its file name. Assistive
 * technology and text queries still read the whole path.
 *
 * @summary a long path with its middle folders dropped
 */
export const Basic: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, canvasElement }) => {
    const shown = await fittedLine(canvasElement);

    await expect(shown.textContent).toMatch(
      /^\/home\/…\/.*checkout-row\.tsx$/u,
    );
    await expect(canvas.getByText(PATH)).toBeInTheDocument();
  },
};

/**
 * Selecting the shortened form selects the whole path beneath it, so copying
 * copies the whole path, as selecting end-truncated text did.
 *
 * @summary selecting a shortened path selects the whole path
 */
export const SelectsWholeText: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const shown = await fittedLine(canvasElement);
    const line = shown.parentElement!;
    const box = shown.getBoundingClientRect();

    // A press on the shortened form lands in the whole text beneath it.
    const caret = document.caretRangeFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );

    await expect(caret?.startContainer.textContent).toBe(PATH);

    const selection = document.getSelection()!;

    selection.selectAllChildren(line);

    const selected = selection.toString();

    selection.removeAllRanges();

    await expect(selected).toBe(PATH);
  },
};

/**
 * A branch keeps its prefix and drops whole words, so the cut lands on a
 * separator.
 *
 * @summary a long branch name cut between words
 */
export const Branch: Story = {
  tags: ["ai-generated"],
  args: {
    text: "feat/retire-the-grep-tool-after-unified-search-ships",
    kind: "branch",
  },
  play: async ({ canvasElement }) => {
    const shown = await fittedLine(canvasElement);

    await expect(shown.textContent).toMatch(/^feat\/…-[a-z-]+ships$/u);
  },
};

/**
 * A file name keeps its extension; the cut falls inside its stem.
 *
 * @summary a long file name cut inside its stem
 */
export const FileName: Story = {
  tags: ["ai-generated"],
  args: {
    text: "Screenshot 2026-12-09 at 10.42.13 of the checkout tree.png",
    kind: "file",
  },
  play: async ({ canvasElement }) => {
    const shown = await fittedLine(canvasElement);

    await expect(shown.textContent).toMatch(/^Screenshot.*….*\.png$/u);
  },
};

/**
 * A box narrower than the file name keeps its extension and as much of the
 * name as fits.
 *
 * @summary a box narrower than the file name
 */
export const Narrow: Story = {
  tags: ["ai-generated"],
  decorators: [
    (Story) => (
      <div className="w-24">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const shown = await fittedLine(canvasElement);

    await expect(shown.textContent).toMatch(/….*\.tsx$/u);
  },
};

/**
 * Text that fits shows whole, as one plain string.
 *
 * @summary short text left untouched
 */
export const Fits: Story = {
  tags: ["ai-generated"],
  args: { text: "main", kind: "branch" },
  play: async ({ canvas }) => {
    const shown = canvas.getByText("main");

    await expect(shown).toBeVisible();
    await expect(shown).not.toHaveAttribute("aria-hidden");
  },
};

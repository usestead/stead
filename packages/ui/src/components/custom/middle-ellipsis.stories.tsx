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

/** Selects `start`–`end` of the shortened form's text, dispatches a copy,
 *  and returns what the copy put on the clipboard, what was selected, and
 *  whether the selection still starts and ends where it was made. */
function copySelection(shown: HTMLElement, start: number, end: number) {
  const node = shown.firstChild;

  if (!(node instanceof Text))
    throw new Error("the shortened form has no text");

  const range = document.createRange();

  range.setStart(node, start);
  range.setEnd(node, end);

  const selection = document.getSelection()!;

  selection.removeAllRanges();
  selection.addRange(range);

  const clipboardData = new DataTransfer();

  document.dispatchEvent(
    new ClipboardEvent("copy", { clipboardData, cancelable: true }),
  );

  const selected = selection.toString();
  const after = selection.getRangeAt(0);

  const unmoved =
    after.startContainer === node &&
    after.startOffset === start &&
    after.endContainer === node &&
    after.endOffset === end;

  selection.removeAllRanges();

  return { copied: clipboardData.getData("text/plain"), selected, unmoved };
}

/**
 * A copy that selects the whole shortened form copies the whole path, and
 * leaves the shortened form on screen.
 *
 * @summary copying a whole shortened path copies the whole path
 */
export const CopiesWholeName: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const shown = await fittedLine(canvasElement);
    const visible = shown.textContent!;

    const { copied, unmoved } = copySelection(shown, 0, visible.length);

    await expect(copied).toBe(PATH);
    await expect(shown).toHaveTextContent(visible);
    await expect(unmoved).toBe(true);
  },
};

/**
 * Selecting part of the shortened form, as a double-click on one word does,
 * selects the characters it shows, and the copy leaves them as they are.
 *
 * @summary copying part of a shortened path copies what it shows
 */
export const CopiesWhatPartShows: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const shown = await fittedLine(canvasElement);
    const visible = shown.textContent!;

    const { copied, selected } = copySelection(shown, 1, 5);

    await expect(selected).toBe(visible.slice(1, 5));
    // The listener leaves the copy to the browser, which copies the selection.
    await expect(copied).toBe("");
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

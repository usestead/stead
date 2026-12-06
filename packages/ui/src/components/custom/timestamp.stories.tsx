import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";

import { Timestamp } from "./timestamp.js";

const AT = "2026-10-11T12:00:00Z";

const meta = {
  component: Timestamp,
  tags: ["autodocs"],
  args: { at: AT },
} satisfies Meta<typeof Timestamp>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Rows of the open panel: one `dt` per zone, plus the epoch row. */
async function panel() {
  return await screen.findByRole("dialog");
}

/**
 * The default zones, UTC and the browser's own. The trigger wraps a `<time>`
 * carrying the machine-readable instant; hovering it opens the panel with a
 * relative heading, one row per zone, and the epoch milliseconds.
 *
 * @summary default zones: UTC and the browser's zone, opened on hover
 */
export const Basic: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const trigger = canvas.getByText(/^2026-10-11 \d\d:\d\d \S+$/);

    await expect(trigger.tagName).toBe("TIME");
    await expect(trigger).toHaveAttribute(
      "datetime",
      "2026-10-11T12:00:00.000Z",
    );
    await userEvent.hover(trigger);

    const dialog = within(await panel());

    await expect(dialog.getByText(/UTC \(GMT(\+0)?\)$/)).toBeVisible();
    await expect(dialog.getByText("1791720000000")).toBeVisible();
    await expect(dialog.getByText(/ago$/)).toBeVisible();
  },
};

/**
 * Each zone is a row of its own, with its GMT offset and its own clock time.
 * These zones are far from any viewer's, so all four rows always show. The
 * viewer's own zone is tagged "Local".
 *
 * @summary extra zones: offset, date and time per row, local tagged
 */
export const ExtraZones: Story = {
  tags: ["ai-generated"],
  args: { zones: ["UTC", "America/New_York", "Asia/Tokyo", "~local"] },
  play: async ({ canvas }) => {
    await userEvent.hover(canvas.getByText("2026-10-11 12:00 UTC"));

    const dialog = within(await panel());

    await expect(dialog.getByText("America/New_York (GMT-4)")).toBeVisible();
    await expect(dialog.getByText("08:00:00")).toBeVisible();
    await expect(dialog.getByText("Asia/Tokyo (GMT+9)")).toBeVisible();
    await expect(dialog.getByText("21:00:00")).toBeVisible();
    await expect(dialog.getByText(/^Local · /)).toBeVisible();
  },
};

/**
 * The trigger ends with the short name of its zone, so a reader never takes
 * a time in one zone for their own.
 *
 * @summary the trigger names the first zone
 */
export const FirstZoneNamed: Story = {
  tags: ["ai-generated"],
  args: { zones: ["America/New_York", "UTC"] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("2026-10-11 08:00 EDT")).toBeVisible();
  },
};

/**
 * Entries that name the same zone, such as `UTC` and its alias `Etc/UTC`,
 * show one row, in the order each zone first appeared.
 *
 * @summary duplicate and aliased zones: one row
 */
export const DuplicateZones: Story = {
  tags: ["ai-generated"],
  args: { zones: ["UTC", "Etc/UTC", "UTC"] },
  play: async ({ canvas }) => {
    await userEvent.hover(canvas.getByText("2026-10-11 12:00 UTC"));

    const dialog = within(await panel());

    await expect(dialog.getAllByText(/\(GMT(\+0)?\)$/)).toHaveLength(1);
  },
};

/**
 * A zone name the runtime does not know is dropped, and the rest still show.
 *
 * @summary invalid zone: dropped, others kept
 */
export const InvalidZone: Story = {
  tags: ["ai-generated"],
  args: { zones: ["Mars/Olympus", "UTC"] },
  play: async ({ canvas }) => {
    await userEvent.hover(canvas.getByText("2026-10-11 12:00 UTC"));

    const dialog = within(await panel());

    await expect(dialog.queryByText(/Mars/)).toBeNull();
    await expect(dialog.getByText(/^UTC \(GMT(\+0)?\)$/)).toBeVisible();
  },
};

/**
 * The panel's heading says how long ago an instant was, or how soon it comes.
 *
 * @summary relative heading: past and future
 */
export const RelativeHeading: Story = {
  tags: ["ai-generated"],
  args: { zones: ["UTC"] },
  render: () => (
    <p>
      <Timestamp at={Date.now() - 4 * 60_000} zones={["UTC"]} />
      {" and "}
      <Timestamp at={Date.now() + 3 * 86_400_000} zones={["UTC"]} />
    </p>
  ),
  play: async ({ canvasElement }) => {
    const [past, future] = Array.from(canvasElement.querySelectorAll("time"));

    await userEvent.hover(past!);
    await expect(await screen.findByText("4 minutes ago")).toBeVisible();
    await userEvent.unhover(past!);
    await userEvent.hover(future!);
    await expect(await screen.findByText("in 3 days")).toBeVisible();
  },
};

/**
 * Tab to the trigger opens the panel, and Escape closes it again, so the
 * values reach a keyboard user.
 *
 * @summary keyboard: focus opens the panel, Escape closes it
 */
export const KeyboardOpen: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await userEvent.tab();
    await expect(canvas.getByRole("button")).toHaveFocus();
    await expect(await panel()).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

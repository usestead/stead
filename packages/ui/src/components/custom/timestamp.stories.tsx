import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";

import { Timestamp } from "./timestamp.js";

const AT = "2026-10-11T12:00:00Z";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const meta = {
  component: Timestamp,
  tags: ["autodocs"],
  args: { at: AT },
} satisfies Meta<typeof Timestamp>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The open panel, once its fade-in has made it visible. */
async function panel() {
  const dialog = await screen.findByRole("dialog");

  await waitFor(() => expect(dialog).toBeVisible());

  return within(dialog);
}

const NOW = Date.UTC(2026, 9, 11, 12, 0, 0);

const LADDER: Array<[string, number]> = [
  ["Within a minute", NOW - 20_000],
  ["Within the hour", NOW - 12 * MINUTE],
  ["Earlier today", NOW - 3 * HOUR],
  ["Yesterday", NOW - DAY],
  ["Tomorrow", NOW + DAY],
  ["This year", NOW - 90 * DAY],
  ["An older year", NOW - 730 * DAY],
  ["In the future, within the hour", NOW + 5 * MINUTE],
];

/**
 * The default reading is the viewer's own and human: minutes inside the hour,
 * then "Today", "Yesterday", the date, and the year once it is not this one.
 * Every row reads against the same fixed time, so the formats sit side by
 * side. The trigger wraps a real `<time datetime>`.
 *
 * @summary natural format: the full ladder against one fixed time
 */
export const Natural: Story = {
  tags: ["ai-generated"],
  // The clock is pinned, so the same readings appear on every run.
  beforeEach: () => {
    const original = Date.now;

    Date.now = () => NOW;

    return () => {
      Date.now = original;
    };
  },
  render: () => (
    <dl className="grid grid-cols-[auto_auto] justify-start gap-x-6 gap-y-1">
      {LADDER.map(([label, at]) => (
        <div key={label} className="col-span-2 grid grid-cols-subgrid">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>
            <Timestamp at={at} />
          </dd>
        </div>
      ))}
    </dl>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByText("just now")).toBeVisible();
    await expect(canvas.getByText("12 min ago")).toBeVisible();
    await expect(canvas.getByText("in 5 min")).toBeVisible();
    await expect(canvas.getByText(/2024/)).toBeVisible();
    // Which of Today, Yesterday and Tomorrow a viewer's zone gives is its own
    // business (the unit tests pin the zone), so only the count is checked.
    await expect(canvasElement.querySelectorAll("time")).toHaveLength(8);
  },
};

/**
 * The relative format keeps the age of the instant in the inline text, past
 * and future.
 *
 * @summary relative format: "3 days ago" and "in 2 days"
 */
export const Relative: Story = {
  tags: ["ai-generated"],
  render: () => (
    <p className="flex flex-col gap-1">
      <Timestamp at={Date.now() - 3 * DAY} format="relative" />
      <Timestamp at={Date.now() + 2 * DAY + HOUR} format="relative" />
    </p>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByText("3 days ago")).toBeVisible();
    await expect(canvas.getByText("in 2 days")).toBeVisible();
  },
};

/**
 * The absolute format prints the instant in the first zone, with that zone's
 * short name, whatever the viewer's locale.
 *
 * @summary absolute format: a fixed layout with the zone named
 */
export const Absolute: Story = {
  tags: ["ai-generated"],
  args: { format: "absolute", zones: ["America/New_York", "UTC"] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("2026-10-11 08:00 EDT")).toBeVisible();
  },
};

/**
 * The panel reads the precise age, then one row per zone: its offset, the long
 * date and the clock time, with the viewer's own zone tagged "Local". These
 * zones are far from any viewer's, so every row always shows. The epoch
 * milliseconds close the panel.
 *
 * @summary the panel: precise age, a row per zone, Unix milliseconds
 */
export const ManyZones: Story = {
  tags: ["ai-generated"],
  args: {
    format: "absolute",
    zones: ["UTC", "America/New_York", "Asia/Tokyo", "~local"],
  },
  play: async ({ canvas }) => {
    await userEvent.hover(canvas.getByText("2026-10-11 12:00 UTC"));

    const dialog = await panel();

    await expect(dialog.getByText("GMT-4")).toBeVisible();
    await expect(dialog.getByText("GMT+9")).toBeVisible();
    // The viewer's zone is one of these rows, whichever it is, so exactly one
    // row carries the tag.
    await expect(dialog.getAllByText(/· Local$/)).toHaveLength(1);
    await expect(dialog.getByText("1791720000000")).toBeVisible();
    await expect(dialog.getByText(/ago$/)).toBeVisible();
  },
};

/**
 * Entries that name the same zone, such as `UTC` and its alias `Etc/UTC`,
 * show one row.
 *
 * @summary duplicate and aliased zones: one row
 */
export const DuplicateZones: Story = {
  tags: ["ai-generated"],
  args: { format: "absolute", zones: ["UTC", "Etc/UTC", "UTC"] },
  play: async ({ canvas }) => {
    await userEvent.hover(canvas.getByText("2026-10-11 12:00 UTC"));
    await expect((await panel()).getAllByRole("listitem")).toHaveLength(1);
  },
};

/**
 * A zone name the runtime does not know is dropped, and the rest still show.
 *
 * @summary invalid zone: dropped, others kept
 */
export const InvalidZone: Story = {
  tags: ["ai-generated"],
  args: { format: "absolute", zones: ["Mars/Olympus", "UTC"] },
  play: async ({ canvas }) => {
    await userEvent.hover(canvas.getByText("2026-10-11 12:00 UTC"));

    const dialog = await panel();

    await expect(dialog.getAllByRole("listitem")).toHaveLength(1);
    await expect(dialog.queryByText(/Mars/)).toBeNull();
  },
};

/**
 * The panel's age counts the largest units precisely, for a past instant and
 * a future one.
 *
 * @summary precise age: past and future
 */
export const PreciseAge: Story = {
  tags: ["ai-generated"],
  render: () => (
    <p className="flex flex-col gap-1">
      <Timestamp
        at={Date.now() - (3 * DAY + 4 * HOUR + 57.5 * MINUTE)}
        zones={["UTC"]}
      />
      <Timestamp
        at={Date.now() + (2 * DAY + 5 * HOUR + 30 * MINUTE)}
        zones={["UTC"]}
      />
    </p>
  ),
  play: async ({ canvasElement }) => {
    const [past, future] = Array.from(canvasElement.querySelectorAll("time"));

    await userEvent.hover(past!);
    await waitFor(async () =>
      expect(
        await screen.findByText(/^3 days, 4 hours, 5\d minutes ago$/),
      ).toBeVisible(),
    );
    await userEvent.unhover(past!);
    await userEvent.hover(future!);
    await waitFor(async () =>
      expect(
        await screen.findByText(/^in 2 days, 5 hours, \d+ minutes$/),
      ).toBeVisible(),
    );
  },
};

/**
 * The panel uses semantic tokens only, so it follows the dark theme.
 *
 * @summary the panel in the dark theme
 */
export const Dark: Story = {
  tags: ["ai-generated"],
  args: { format: "absolute", zones: ["UTC", "Asia/Tokyo"] },
  globals: { theme: "dark" },
  play: async ({ canvas }) => {
    await userEvent.hover(canvas.getByText("2026-10-11 12:00 UTC"));
    await expect((await panel()).getByText("GMT+9")).toBeVisible();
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
    // Opening does not move focus: the panel has nothing to operate.
    await expect(canvas.getByRole("button")).toHaveFocus();
    await panel();
    await expect(canvas.getByRole("button")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

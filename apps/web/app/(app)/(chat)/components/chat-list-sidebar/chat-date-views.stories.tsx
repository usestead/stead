import { type ComponentProps, useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import { addHours, format, startOfMonth, subDays, subHours } from "date-fns";
import { expect, fn, userEvent, within } from "storybook/test";

import type { ChatListItemResponse } from "@/lib/api/generated/models";
import type { DateView } from "../chat-list-view";
import { ChatDateViews, DateViewSwitcher } from "./chat-date-views";

function chat(
  id: string,
  title: string,
  daysAgo: number,
  hoursAgo = 0,
): ChatListItemResponse {
  // Dated relative to now, so the views open on a period with activity.
  const updatedAt = subHours(subDays(new Date(), daysAgo), hoursAgo);

  return {
    workspaceGeneration: 0,
    id,
    ownerUserId: "u1",
    title,
    lastMessage: null,
    runningJobs: 0,
    visibility: "private",
    projectId: null,
    workspace: { root: null, pin: null },
    modelSelection: null,
    createdAt: updatedAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    archivedAt: null,
  };
}

const TITLES = [
  "Grant application draft",
  "Podcast episode outline",
  "Poem about the North Sea",
  "SQL window functions",
  "Storyboard for a 30s ad",
  "Pitch deck for the seed round",
  "Refactor the auth middleware",
  "Trip plan: Lisbon in March",
];

// The first of this month, at noon.
const firstOfMonth = addHours(startOfMonth(new Date()), 12);

// Two now, one on the first of the month, then a scatter over the past year
// that thins out with age.
const CHATS = [
  chat("today-1", "Explain transformers simply", 0),
  chat("today-2", "Cover letter for design role", 0),
  {
    ...chat("month-start", "Monthly planning review", 0),
    updatedAt: firstOfMonth.toISOString(),
  },
  ...Array.from({ length: 90 }, (_, index) =>
    chat(
      `past-${index}`,
      TITLES[index % TITLES.length]!,
      1 + Math.floor((index * index) / 25),
      (index * 7) % 12,
    ),
  ),
];

const ROW_PROPS = { projects: [] };

/** The switcher over the calendar layouts, as the rail composes them. */
function DateViewsInRail({
  view: initialView,
  onViewChange,
  ...props
}: ComponentProps<typeof ChatDateViews>) {
  const [view, setView] = useState<DateView>(initialView);

  const changeView = (next: DateView) => {
    setView(next);
    onViewChange(next);
  };

  return (
    <SidebarProvider className="min-h-0">
      <div className="w-64 bg-sidebar p-2">
        <DateViewSwitcher view={view} onViewChange={changeView} />
        {view !== "list" && (
          <ChatDateViews {...props} view={view} onViewChange={changeView} />
        )}
      </div>
    </SidebarProvider>
  );
}

const meta = {
  component: ChatDateViews,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    nextjs: { appDirectory: true, navigation: { pathname: "/" } },
  },
  args: {
    view: "week",
    onViewChange: fn(),
    chats: CHATS,
    loading: false,
    rowProps: ROW_PROPS,
  },
  render: (args) => <DateViewsInRail {...args} />,
} satisfies Meta<typeof ChatDateViews>;

export default meta;

type Story = StoryObj<typeof meta>;

const todayHeading = () => format(new Date(), "EEEE d MMMM");

/**
 * The week strip over each day that has Chats, newest day first, each row
 * with its time of day.
 *
 * @summary Monday-to-Sunday strip, then Chats under day headings
 */
export const Week: Story = {
  tags: ["ai-generated"],
  args: { view: "week" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText(todayHeading())).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: /Explain transformers simply/ }),
    ).toBeVisible();
  },
};

/**
 * The month grid opens on today, with today's Chats listed below it.
 *
 * @summary month grid with today's Chats below
 */
export const Month: Story = {
  tags: ["ai-generated"],
  args: { view: "month" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByText(format(new Date(), "MMMM yyyy")),
    ).toBeVisible();
    await expect(canvas.getByText(todayHeading())).toBeVisible();
  },
};

/**
 * Picking another day of the month lists that day's Chats instead of
 * today's.
 *
 * @summary picking a day lists its Chats
 */
export const MonthPicksDay: Story = {
  tags: ["ai-generated"],
  args: { view: "month" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(
      canvas.getByRole("button", {
        name: new RegExp(`^${format(firstOfMonth, "EEEE d MMMM")}, `),
      }),
    );
    await expect(
      canvas.getByRole("link", { name: /Monthly planning review/ }),
    ).toBeVisible();

    if (firstOfMonth.getDate() !== new Date().getDate()) {
      await expect(
        canvas.queryByRole("link", { name: /Cover letter for design role/ }),
      ).not.toBeInTheDocument();
    }
  },
};

/**
 * Twelve month heatmaps with their totals, the year as it first appears.
 *
 * @summary year of month heatmaps with per-month totals
 */
export const Year: Story = {
  tags: ["ai-generated"],
  args: { view: "year" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const month = format(new Date(), "MMMM yyyy");

    await expect(canvas.getByText(format(new Date(), "yyyy"))).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: new RegExp(`^${month}, `) }),
    ).toBeVisible();
  },
};

/**
 * Picking a month in the Year layout opens it in the Month layout.
 *
 * @summary a month of the year opens in Month
 */
export const YearOpensMonth: Story = {
  tags: ["ai-generated"],
  args: { view: "year" },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const month = format(new Date(), "MMMM yyyy");

    await expect(canvas.getByText(format(new Date(), "yyyy"))).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: new RegExp(`^${month}, `) }),
    );
    await expect(canvas.getByText(month)).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Month" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(args.onViewChange).toHaveBeenCalledWith("month");
  },
};

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import { format, subDays, subHours } from "date-fns";
import { expect, fn, userEvent, within } from "storybook/test";

import type { ChatListItemResponse } from "@/lib/api/generated/models";
import type { DateView } from "../chat-list-view";
import { ChatDateViews, DateViewSwitcher } from "./chat-date-views";

type CalendarView = Exclude<DateView, "list">;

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

// Two today, then a scatter over the past year that thins out with age.
const CHATS = [
  chat("today-1", "Explain transformers simply", 0),
  chat("today-2", "Cover letter for design role", 0, 0.5),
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
function DateViewsInRail({ initialView }: { initialView: CalendarView }) {
  const [view, setView] = useState<DateView>(initialView);

  return (
    <SidebarProvider className="min-h-0">
      <div className="w-64 bg-sidebar p-2">
        <DateViewSwitcher view={view} onViewChange={setView} />
        {view !== "list" && (
          <ChatDateViews
            view={view}
            onViewChange={setView}
            chats={CHATS}
            loading={false}
            rowProps={ROW_PROPS}
          />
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
  render: (args) => <DateViewsInRail initialView={args.view} />,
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
 * The month grid opens on today with today's Chats listed; picking another
 * day lists that day's instead.
 *
 * @summary month grid with the picked day's Chats below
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

    await userEvent.click(
      canvas.getByRole("button", {
        name: new RegExp(`^${format(new Date(), "EEEE d MMMM")}`),
      }),
    );
    await expect(
      canvas.getByRole("link", { name: /Cover letter for design role/ }),
    ).toBeVisible();
  },
};

/**
 * Twelve month heatmaps with their totals; picking a month opens it in the
 * Month layout.
 *
 * @summary year of month heatmaps that open a month
 */
export const Year: Story = {
  tags: ["ai-generated"],
  args: { view: "year" },
  play: async ({ canvasElement }) => {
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
  },
};

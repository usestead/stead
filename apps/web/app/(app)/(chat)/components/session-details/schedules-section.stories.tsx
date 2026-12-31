import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarProvider,
} from "@workspace/ui/components/sidebar";

import { jsonResponse } from "@/lib/test-support/fetch-responses";
import type { OwnedScheduleResponse } from "@/lib/api/generated/models";
import {
  ARCHIVED_ANSWER,
  fakeSchedulesApi,
  SCHEDULE_CHAT_ID,
  weekdayReport,
} from "@/lib/services/schedules/schedule-fixtures";

import { SchedulesSectionView, useSchedulesSection } from "./schedules-section";

const OTHER_CHAT_ID = "0197aaaa-0000-7000-8000-000000000002";

const paused: OwnedScheduleResponse = {
  ...weekdayReport,
  pausedAt: "2026-12-30T09:00:00.000Z",
};

/** The section over the real queries, with a way to another Chat. */
function LiveSection() {
  const [chatId, setChatId] = useState(SCHEDULE_CHAT_ID);
  const { summary, content } = useSchedulesSection(chatId, true);

  return (
    <>
      <button type="button" onClick={() => setChatId(OTHER_CHAT_ID)}>
        Open another Chat
      </button>
      <p data-testid="summary">{summary}</p>
      {content}
    </>
  );
}

const meta = {
  title: "Chat/Session details/Schedules section",
  component: SchedulesSectionView,
  args: { schedules: [weekdayReport] },
  parameters: { layout: "fullscreen" },
  // The section sits in the details sidebar, as in the app, with a query
  // cache of its own.
  decorators: [
    (Story) => {
      const [client] = useState(
        () =>
          new QueryClient({ defaultOptions: { queries: { retry: false } } }),
      );

      return (
        <QueryClientProvider client={client}>
          <SidebarProvider keyboardShortcut={null}>
            <Sidebar collapsible="none">
              <SidebarContent>
                <SidebarGroup>
                  <SidebarGroupContent>
                    <Story />
                  </SidebarGroupContent>
                </SidebarGroup>
              </SidebarContent>
            </Sidebar>
          </SidebarProvider>
        </QueryClientProvider>
      );
    },
  ],
} satisfies Meta<typeof SchedulesSectionView>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Use for a schedule that waits for its next time: the title, the expression and its zone, the next time in that zone, and the instruction. The model wrote the title and the instruction, so markup in them is text.
 *
 * @summary a schedule that waits for its next time
 */
export const Active: Story = {
  tags: ["ai-generated"],
  args: {
    schedules: [
      { ...weekdayReport, prompt: "Summarize <b>my</b> [pull requests](x)." },
    ],
  },
  play: async ({ canvas }) => {
    const row = within(canvas.getByRole("listitem", { name: "Pull requests" }));

    await expect(row.getByText("0 8 * * 1-5")).toBeVisible();
    await expect(row.getByText(/Europe\/Madrid/u)).toBeVisible();
    await expect(row.getByText(/^Next/u)).toHaveTextContent(
      /^Next 2099-01-05 08:00 GMT\+1$/u,
    );
    await expect(
      row.getByText("Summarize <b>my</b> [pull requests](x)."),
    ).toBeVisible();
    await expect(
      row.getByRole("button", { name: "Pause Pull requests" }),
    ).toBeEnabled();
    await expect(row.queryByText("Paused")).toBeNull();
  },
};

/**
 * Use for a Chat without a schedule: one muted line.
 *
 * @summary no schedule in this Chat
 */
export const NoSchedules: Story = {
  tags: ["ai-generated"],
  args: { schedules: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No schedules yet")).toBeVisible();
    await expect(canvas.queryByRole("list")).toBeNull();
  },
};

/**
 * Use for a schedule with one time that passed while the Chat was busy: it says since when it is due, in its own zone.
 *
 * @summary a due schedule that waits for the Chat
 */
export const Due: Story = {
  tags: ["ai-generated"],
  args: {
    schedules: [
      {
        ...weekdayReport,
        cron: null,
        at: "2026-12-30T15:00",
        nextAt: "2026-12-30T14:00:00.000Z",
      },
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^Once at/u)).toHaveTextContent(
      "Once at 2026-12-30 15:00, Europe/Madrid",
    );
    await expect(canvas.getByText(/^Due since/u)).toHaveTextContent(
      "Due since 2026-12-30 15:00 GMT+1",
    );
  },
};

/**
 * Use for a Chat in which the owner has accepted no permission mode: the entry says what the owner must do.
 *
 * @summary a schedule that waits for a message of the owner
 */
export const NoModeProblem: Story = {
  tags: ["ai-generated"],
  args: { schedules: [{ ...weekdayReport, problem: "no_mode" }] },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        "This schedule cannot start until you send a message in its Chat.",
      ),
    ).toBeVisible();
  },
};

/**
 * Use for a Chat whose model is gone.
 *
 * @summary a schedule without a usable model
 */
export const NoModelProblem: Story = {
  tags: ["ai-generated"],
  args: { schedules: [{ ...weekdayReport, problem: "no_model" }] },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        "This schedule cannot start because its Chat has no usable model.",
      ),
    ).toBeVisible();
  },
};

/**
 * Use for the pause and the resume of one schedule, over the real queries: each change reads the list again, and the action turns into its opposite.
 *
 * @summary pause and resume
 */
export const PauseAndResume: Story = {
  tags: ["ai-generated"],
  parameters: { controls: { disable: true } },
  render: () => <LiveSection />,
  beforeEach: () => fakeSchedulesApi([weekdayReport]),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Pause Pull requests" }),
    );
    await expect(await canvas.findByText("Paused")).toBeVisible();
    await expect(canvas.getByTestId("summary")).toHaveTextContent("1 schedule");
    await userEvent.click(
      canvas.getByRole("button", { name: "Resume Pull requests" }),
    );
    await waitFor(() => expect(canvas.queryByText("Paused")).toBeNull());
  },
};

/**
 * Use for a delete: a dialog asks first, and the list then goes on without the schedule.
 *
 * @summary delete after a question
 */
export const Delete: Story = {
  tags: ["ai-generated"],
  parameters: { controls: { disable: true } },
  render: () => <LiveSection />,
  beforeEach: () => fakeSchedulesApi([weekdayReport]),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Delete Pull requests" }),
    );

    const dialog = within(await screen.findByRole("alertdialog"));

    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await expect(canvas.getByRole("listitem")).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: "Delete Pull requests" }),
    );
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await expect(await canvas.findByText("No schedules yet")).toBeVisible();
    await expect(canvas.getByTestId("summary")).toHaveTextContent(
      "No schedules",
    );
  },
};

/**
 * Use for a change that the API did not make: the entry keeps its state and says what failed. Another Chat shows nothing of it.
 *
 * @summary a change that failed
 */
export const FailedChange: Story = {
  tags: ["ai-generated"],
  parameters: { controls: { disable: true } },
  render: () => <LiveSection />,
  beforeEach: () =>
    fakeSchedulesApi(
      [
        weekdayReport,
        {
          ...weekdayReport,
          id: "other",
          chatId: OTHER_CHAT_ID,
          title: "Other",
        },
      ],
      () => jsonResponse({ message: "The database is not available." }, 503),
    ),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Pause Pull requests" }),
    );
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Could not pause this schedule. The database is not available.",
    );
    await expect(canvas.queryByText("Paused")).toBeNull();
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Pause Pull requests" }),
      ).toBeEnabled(),
    );

    await userEvent.click(
      canvas.getByRole("button", { name: "Open another Chat" }),
    );
    await expect(
      await canvas.findByRole("listitem", { name: "Other" }),
    ).toBeVisible();
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

/**
 * Use for an archived Chat: a resume fails, and the entry says what the owner must do. A delete stays possible.
 *
 * @summary a resume in an archived Chat
 */
export const ArchivedChat: Story = {
  tags: ["ai-generated"],
  parameters: { controls: { disable: true } },
  render: () => <LiveSection />,
  beforeEach: () =>
    fakeSchedulesApi([paused], () => jsonResponse(ARCHIVED_ANSWER, 409)),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Resume Pull requests" }),
    );
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Could not resume this schedule. A schedule cannot resume in an archived Chat. Unarchive the Chat first.",
    );
    await expect(canvas.getByText("Paused")).toBeVisible();
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Delete Pull requests" }),
      ).toBeEnabled(),
    );
  },
};

/**
 * Use while the first read runs.
 *
 * @summary the first read of the list
 */
export const Loading: Story = {
  tags: ["ai-generated"],
  args: { schedules: [], loading: true },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("status", { name: "Loading schedules" }),
    ).toBeVisible();
    await expect(canvas.queryByText("No schedules yet")).toBeNull();
  },
};

/**
 * Use for a first read that failed: the line offers another try.
 *
 * @summary a list that could not be read
 */
export const LoadFailed: Story = {
  tags: ["ai-generated"],
  args: { schedules: [], error: "Failed to fetch", onRetry: fn() },
  play: async ({ canvas, args }) => {
    await expect(
      canvas.getByText("Schedules could not be loaded"),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(args.onRetry).toHaveBeenCalledOnce();
  },
};

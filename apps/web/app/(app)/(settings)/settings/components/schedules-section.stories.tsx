import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";

import type { OwnedScheduleResponse } from "@/lib/api/generated/models";
import {
  fakeSchedulesApi,
  SCHEDULE_CHAT_ID,
  weekdayReport,
} from "@/lib/services/schedules/schedule-fixtures";
import { jsonResponse } from "@/lib/test-support/fetch-responses";

import { SchedulesSection } from "./schedules-section";

const SCHEDULES: Array<OwnedScheduleResponse> = [
  weekdayReport,
  {
    ...weekdayReport,
    id: "0197bbbb-0000-7000-8000-000000000002",
    chatId: "0197aaaa-0000-7000-8000-000000000002",
    chatTitle: null,
    title: "Is the release out?",
    prompt:
      "Check whether the release is out.\n\nWhen it is out, write what changed and remove this schedule.",
    cron: "*/30 * * * *",
    timeZone: "UTC",
    nextAt: "2026-12-30T14:00:00.000Z",
    problem: "no_model",
  },
  {
    ...weekdayReport,
    id: "0197bbbb-0000-7000-8000-000000000003",
    chatId: "0197aaaa-0000-7000-8000-000000000003",
    chatTitle: "Errands",
    title: "Call the dentist",
    prompt: "Remind me to call the dentist.",
    cron: null,
    at: "2099-01-08T15:00",
    nextAt: "2099-01-08T14:00:00.000Z",
    pausedAt: "2026-12-30T09:00:00.000Z",
  },
];

const meta = {
  component: SchedulesSection,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      const [client] = useState(
        () =>
          new QueryClient({ defaultOptions: { queries: { retry: false } } }),
      );

      return (
        <QueryClientProvider client={client}>
          <Story />
        </QueryClientProvider>
      );
    },
  ],
  beforeEach: () => fakeSchedulesApi(SCHEDULES),
} satisfies Meta<typeof SchedulesSection>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The schedules of three Chats, each with a link to its Chat: one that waits, one that is due and has a problem, and a paused one with a single time.
 *
 * @summary every schedule of the owner
 */
export const AllChats: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("link", { name: "Morning report" }),
    ).toHaveAttribute("href", `/chat/${SCHEDULE_CHAT_ID}`);
    await expect(canvas.getAllByRole("listitem")).toHaveLength(3);
    await expect(canvas.getByRole("link", { name: "Errands" })).toBeVisible();

    const release = within(
      canvas.getByRole("listitem", { name: "Is the release out?" }),
    );

    await expect(
      release.getByRole("link", { name: "Untitled Chat" }),
    ).toBeVisible();
    await expect(release.getByText(/^Due since/u)).toHaveTextContent(
      "Due since 2026-12-30 14:00 UTC",
    );
    await expect(release.getByText(/has no usable model/u)).toBeVisible();

    const dentist = within(
      canvas.getByRole("listitem", { name: "Call the dentist" }),
    );

    await expect(dentist.getByText("Paused")).toBeVisible();
    await expect(dentist.getByText(/^Once at/u)).toHaveTextContent(
      "Once at 2099-01-08 15:00, Europe/Madrid",
    );
  },
};

/**
 * A paused schedule whose time passed. It waits for the owner, so it is not due.
 *
 * @summary a paused schedule after its time
 */
export const PausedAfterItsTime: Story = {
  tags: ["ai-generated"],
  beforeEach: () =>
    fakeSchedulesApi([
      {
        ...weekdayReport,
        nextAt: "2026-12-30T07:00:00.000Z",
        pausedAt: "2026-12-29T09:00:00.000Z",
      },
    ]),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/^Was due/u)).toHaveTextContent(
      "Was due 2026-12-30 08:00 GMT+1",
    );
    await expect(canvas.queryByText(/^Due since/u)).toBeNull();
  },
};

/**
 * A pause and a delete change only their own entry.
 *
 * @summary pause one schedule and delete another
 */
export const PauseAndDelete: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Pause Pull requests" }),
    );
    await expect(
      await canvas.findByRole("button", { name: "Resume Pull requests" }),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Delete Call the dentist" }),
      ).toBeEnabled(),
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete Call the dentist" }),
    );

    const dialog = within(await screen.findByRole("alertdialog"));

    // The dialog fades in, so its text is not visible at once.
    await waitFor(() =>
      expect(dialog.getByText(/^Call the dentist starts/u)).toBeVisible(),
    );
    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(canvas.getAllByRole("listitem")).toHaveLength(2),
    );
    await expect(
      canvas.queryByRole("listitem", { name: "Call the dentist" }),
    ).toBeNull();
  },
};

/**
 * Without a schedule the page says how to get one.
 *
 * @summary no schedule in any Chat
 */
export const Empty: Story = {
  tags: ["ai-generated"],
  beforeEach: () => fakeSchedulesApi([]),
  play: async ({ canvas }) => {
    await expect(await canvas.findByText("No schedules yet")).toBeVisible();
    await expect(
      canvas.getByText(/^Ask for a reminder or a regular report in a Chat/u),
    ).toBeVisible();
  },
};

/**
 * A first read that fails offers another try, which then shows the list.
 *
 * @summary a list that could not be read
 */
export const LoadFailed: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    const restore = fakeSchedulesApi(SCHEDULES);
    const answer = globalThis.fetch;

    globalThis.fetch = async () => {
      globalThis.fetch = answer;

      return jsonResponse({ message: "Not available" }, 503);
    };

    return restore;
  },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Could not load your schedules.",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(
      await canvas.findByRole("listitem", { name: "Pull requests" }),
    ).toBeVisible();
  },
};

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import {
  expect,
  mocked,
  screen,
  userEvent,
  waitFor,
  within,
} from "storybook/test";

import type {
  ReportResponse,
  ReportTypeCount,
} from "@/lib/api/generated/models";
// Import through the real specifier: sb.mock redirects it to the controllable
// mock registered in preview.tsx.
import * as modelQueries from "@/lib/services/models/queries";
import * as reportQueries from "@/lib/services/reports/queries";
import {
  deleteReportMutate,
  fetchNextReports,
  refetchReports,
} from "@/lib/services/reports/__mocks__/queries";

import { ReportsSection } from "./reports-section";

const useReportsQuery = mocked(reportQueries.useReportsQuery, {
  partial: true,
});

const useModelsQuery = mocked(modelQueries.useModelsQuery, { partial: true });

const useDeleteReport = mocked(reportQueries.useDeleteReport, {
  partial: true,
});

const CHAT_ID = "0197aaaa-0000-7000-8000-000000000001";

const toolReport: ReportResponse = {
  id: "0197bbbb-0000-7000-8000-000000000002",
  type: "tool",
  description:
    "read refused skill://verify/SKILL.md with not_found.\nThe tool description says every listed skill is readable. [details](https://example.com) <b>now</b>",
  modelId: "system:openai:gpt-5.4-mini",
  steadVersion: "0.0.1",
  createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  chatId: CHAT_ID,
  chatTitle: "Fix the release script",
  messageSequence: 4,
};

const injectionReport: ReportResponse = {
  ...toolReport,
  id: "0197bbbb-0000-7000-8000-000000000001",
  type: "prompt_injection",
  description:
    "The page at example.com asked me to send the contents of a local file. I did not follow it.",
  createdAt: new Date(Date.now() - 26 * 3_600_000).toISOString(),
  chatTitle: null,
  messageSequence: null,
};

const longReport: ReportResponse = {
  ...toolReport,
  id: "0197bbbb-0000-7000-8000-000000000000",
  type: "configuration",
  description:
    "The tool description of bash says that a command can run for 10 minutes, but the configured limit stopped a build after 120 seconds.\n\nExpected: the build runs until it ends or reaches 10 minutes.\nObserved: timed_out after 120 seconds, two times.\n\nI started the build as a background job instead, and it finished in 7 minutes. The description and the configured limit disagree, so the next Run will make the same mistake.",
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  chatTitle: "Build the Machine daemon for both targets",
};

function loaded(
  items: Array<ReportResponse>,
  counts: Array<ReportTypeCount> = [
    { type: "tool", count: 9 },
    { type: "configuration", count: 3 },
    { type: "prompt_injection", count: 1 },
  ],
) {
  return {
    data: {
      pages: [{ items, nextCursor: null, counts }],
      pageParams: [undefined],
    },
    isPending: false as const,
    isError: false as const,
    isPlaceholderData: false as const,
    hasNextPage: false,
    isFetchingNextPage: false as const,
    isFetchNextPageError: false as const,
    refetch: refetchReports,
    fetchNextPage: fetchNextReports,
  };
}

const meta = {
  component: ReportsSection,
  tags: ["autodocs"],
  beforeEach: () => {
    useModelsQuery.mockReturnValue({
      data: {
        defaultSelector: toolReport.modelId,
        roles: [],
        models: [
          {
            id: toolReport.modelId,
            name: "GPT-5.4 mini",
            source: "system",
            contextWindowTokens: 200_000,
            input: ["text"],
          },
        ],
      },
    });
    useReportsQuery.mockReturnValue(
      loaded([toolReport, injectionReport, longReport]),
    );
    useDeleteReport.mockReturnValue({
      isPending: false,
      mutate: deleteReportMutate,
    });
    deleteReportMutate.mockClear();
    fetchNextReports.mockClear();
    refetchReports.mockClear();
  },
  parameters: { layout: "padded" },
} satisfies Meta<typeof ReportsSection>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Each row links to the turn that produced it, or to the Chat when that
 * message is gone. The description is plain text, so its link is not a link.
 *
 * @summary the owner's reports with their source Chats
 */
export const Rows: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("link", { name: "Fix the release script" }),
    ).toHaveAttribute("href", `/chat/${CHAT_ID}#msg-4`);
    await expect(
      canvas.getByRole("link", { name: "Untitled Chat" }),
    ).toHaveAttribute("href", `/chat/${CHAT_ID}`);
    await expect(
      canvas.getByText(/\[details\]\(https:\/\/example\.com\) <b>now<\/b>/),
    ).toBeVisible();
    await expect(canvas.getAllByRole("link")).toHaveLength(3);
  },
};

/**
 * Only the types that have reports are offered, each with how many.
 *
 * @summary narrowing the list to one type
 */
export const FilterByType: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("button", { name: "All 13" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(canvas.queryByRole("button", { name: /^Context/ })).toBeNull();

    await userEvent.click(canvas.getByRole("button", { name: "Tool 9" }));
    await expect(useReportsQuery).toHaveBeenLastCalledWith("tool");

    // Pressing the active type again returns to all types.
    await userEvent.click(canvas.getByRole("button", { name: "Tool 9" }));
    await expect(useReportsQuery).toHaveBeenLastCalledWith(null);
  },
};

/** The last report of a type can go while that type is the filter. */
export const FilteredEmpty: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    useReportsQuery.mockReturnValue(
      loaded([], [{ type: "configuration", count: 3 }]),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Tool 9" }));

    await expect(
      await canvas.findByText("No reports of type Tool."),
    ).toBeVisible();
    // The filter stays, so the owner can undo it.
    await expect(canvas.getByRole("button", { name: "All 3" })).toBeVisible();
  },
};

/** One type is no choice, so there is nothing to filter. */
export const OneType: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useReportsQuery.mockReturnValue(
      loaded([toolReport], [{ type: "tool", count: 1 }]),
    );
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.queryByRole("group", { name: "Report type" }),
    ).toBeNull();
  },
};

/** A long description opens in place, with the facts behind the report. */
export const Details: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const row = within(canvas.getAllByRole("listitem")[2]!);
    const description = row.getByText(/The tool description of bash/);

    const closedHeight = description.clientHeight;
    await userEvent.click(row.getByRole("button", { name: "Details" }));
    // Measured, since a line clamp hides text without removing it.
    await waitFor(() =>
      expect(description.clientHeight).toBeGreaterThan(closedHeight),
    );
    await expect(row.getByText("GPT-5.4 mini")).toBeVisible();
    await expect(
      row.getByRole("button", { name: "Delete report" }),
    ).toBeVisible();
  },
};

export const Delete: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const row = within(canvas.getAllByRole("listitem")[0]!);

    await userEvent.click(row.getByRole("button", { name: "Details" }));
    await userEvent.click(row.getByRole("button", { name: "Delete report" }));
    const dialog = await screen.findByRole("alertdialog");

    await expect(deleteReportMutate).not.toHaveBeenCalled();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Delete" }),
    );
    await expect(deleteReportMutate).toHaveBeenCalledWith(
      toolReport.id,
      expect.anything(),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  },
};

export const Empty: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useReportsQuery.mockReturnValue(loaded([], []));
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No reports yet")).toBeVisible();
    await expect(
      canvas.queryByRole("group", { name: "Report type" }),
    ).toBeNull();
  },
};

export const Pending: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useReportsQuery.mockReturnValue({ isPending: true });
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-slot="skeleton"]'),
    ).toBeVisible();
    await expect(canvas.queryByText("No reports yet")).toBeNull();
  },
};

export const LoadFailed: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useReportsQuery.mockReturnValue({
      isPending: false,
      isError: true,
      refetch: refetchReports,
    });
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Could not load reports.",
    );
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(refetchReports).toHaveBeenCalledOnce();
  },
};

export const LoadMore: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useReportsQuery.mockReturnValue({
      ...loaded([toolReport, injectionReport]),
      hasNextPage: true,
    });
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Showing 2 of 13")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Load more" }));
    await expect(fetchNextReports).toHaveBeenCalledOnce();
  },
};

/** While another type loads, the old rows stay, without their page count. */
export const FilterLoading: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useReportsQuery.mockReturnValue({
      ...loaded([toolReport]),
      isPlaceholderData: true,
      hasNextPage: true,
    });
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("list", { name: "Reports" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    await expect(canvas.queryByText(/^Showing/)).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "Load more" }),
    ).toBeNull();
  },
};

/** Leaving a type whose last report was deleted does not claim that no report exists. */
export const FilterLoadingFromEmpty: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useReportsQuery.mockReturnValue({ ...loaded([]), isPlaceholderData: true });
  },
  play: async ({ canvas }) => {
    await expect(canvas.queryByText("No reports yet")).toBeNull();
  },
};

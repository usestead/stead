import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, mocked, userEvent, within } from "storybook/test";

import type { AdministrationReportResponse } from "@/lib/api/generated/models";
// Import through the real specifier: sb.mock redirects it to the controllable
// mock registered in preview.tsx.
import * as reportQueries from "@/lib/services/reports/queries";

import AdminReportsPage from "./reports-view";

const useAdministrationReportsQuery = mocked(
  reportQueries.useAdministrationReportsQuery,
  { partial: true },
);

const report: AdministrationReportResponse = {
  id: "0197bbbb-0000-7000-8000-000000000002",
  type: "configuration",
  description:
    "web_search answered not_configured, but the system prompt lists it. [open](https://example.com) <b>now</b>",
  modelId: "system:openai:gpt-5.4-mini",
  steadVersion: "0.0.1",
  createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  chatId: "0197aaaa-0000-7000-8000-000000000001",
  runId: "0197cccc-0000-7000-8000-000000000001",
  owner: { id: "user-1", name: "Ada", email: "ada@example.com" },
};

const unnamed: AdministrationReportResponse = {
  ...report,
  id: "0197bbbb-0000-7000-8000-000000000001",
  type: "model",
  description: "The model repeated the same failed call three times.",
  owner: { id: "user-2", name: null, email: "grace@example.com" },
};

const settled = {
  isPending: false as const,
  isError: false as const,
  isPlaceholderData: false as const,
  hasNextPage: false,
  isFetchingNextPage: false as const,
  isFetchNextPageError: false as const,
};

const meta = {
  component: AdminReportsPage,
  tags: ["autodocs"],
  beforeEach: () => {
    useAdministrationReportsQuery.mockReturnValue({
      ...settled,
      data: {
        pages: [
          {
            items: [report, unnamed],
            nextCursor: null,
            counts: [
              { type: "configuration", count: 4 },
              { type: "model", count: 2 },
            ],
          },
        ],
        pageParams: [undefined],
      },
    });
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof AdminReportsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A report names its owner and shows Chat and Run ids as text. Nothing here
 * opens a Chat or deletes a report, and the description is plain text.
 *
 * @summary the reports of all owners, read-only
 */
export const Rows: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const row = within(canvas.getAllByRole("listitem")[0]!);

    await expect(row.getByText(/^Configuration · Ada ·/)).toBeVisible();
    await expect(
      canvas.getByText(/^Model · grace@example\.com ·/),
    ).toBeVisible();

    await userEvent.click(row.getByRole("button", { name: "Details" }));
    await expect(row.getByText("Ada (ada@example.com)")).toBeVisible();
    await expect(row.getByText(report.chatId)).toBeVisible();
    await expect(row.getByText(report.runId)).toBeVisible();
    await expect(
      row.getByText(/\[open\]\(https:\/\/example\.com\) <b>now<\/b>/),
    ).toBeVisible();
    await expect(canvas.queryByRole("link")).toBeNull();
    await expect(canvas.queryByRole("button", { name: /Delete/ })).toBeNull();
  },
};

export const FilterByType: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Configuration 4" }),
    );
    await expect(useAdministrationReportsQuery).toHaveBeenLastCalledWith(
      "configuration",
    );
  },
};

export const Empty: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    useAdministrationReportsQuery.mockReturnValue({
      ...settled,
      data: {
        pages: [{ items: [], nextCursor: null, counts: [] }],
        pageParams: [undefined],
      },
    });
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No reports yet")).toBeVisible();
  },
};

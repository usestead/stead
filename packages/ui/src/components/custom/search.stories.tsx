import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";

import { SearchTool } from "./search.js";

const result = {
  status: "success",
  results: [
    {
      locator: "kb://space-1/guides/search.md",
      kind: "knowledge",
      title: "Search guide",
      passages: [
        {
          locator: "kb://space-1/guides/search.md:L8-10",
          content:
            "8: Search across the Knowledge Space.\n9: Results include passages.\n10: Open a passage with read.",
          matches: [8, 9],
        },
      ],
    },
    {
      locator: "skill://typescript/SKILL.md",
      kind: "skill",
      passages: [
        {
          locator: "skill://typescript/SKILL.md:L21-22",
          content:
            "21: Search adapter modes are declared per scope.\n22: Unsupported modes fail before execution.",
          matches: [21],
        },
      ],
    },
  ],
  scopes: [
    { scope: "kb://", outcome: "complete" },
    { scope: "skill://", outcome: "indexed" },
    {
      scope: "machine://laptop/work",
      outcome: "unavailable",
      reason: "machine_unavailable",
    },
  ],
  complete: false,
  warnings: [],
};

const meta = {
  component: SearchTool,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="w-[36rem] max-w-full">
        <Story />
      </div>
    ),
  ],
  args: {
    input: {
      patterns: ["search adapter"],
      scopes: ["kb://", "skill://", "machine://laptop/work"],
    },
    output: result,
    errorText: undefined,
    state: "output-available" as const,
  },
} satisfies Meta<typeof SearchTool>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Use for a pattern search across multiple corpora, including a partial result
 * with one unavailable scope.
 *
 * @summary for results grouped by corpus item
 */
export const Basic: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /search/iu }));
    await expect(canvas.getByText("2 items")).toBeInTheDocument();
    await expect(canvas.getByText("Search guide")).toBeInTheDocument();
    await expect(
      canvas.getByText(/unavailable \(machine_unavailable\)/u),
    ).toBeInTheDocument();
    await expect(canvas.getByText("Complete").parentElement).toHaveTextContent(
      "no",
    );
  },
};

/**
 * Use for a query search whose scope has no matching corpus items.
 *
 * @summary for an empty query search
 */
export const QueryWithoutMatches: Story = {
  tags: ["ai-generated"],
  args: {
    input: {
      query: "Where are search adapter modes described?",
      scopes: ["chat://"],
    },
    output: {
      ...result,
      results: [],
      scopes: [{ scope: "chat://", outcome: "full" }],
      complete: undefined,
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /search/iu }));
    await expect(canvas.getByText("Query search")).toBeInTheDocument();
    await expect(canvas.getByText("No results.")).toBeInTheDocument();
    await expect(canvas.getByText("full")).toBeInTheDocument();
  },
};

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { vi } from "vitest";
import { contrastKnownIssue232 } from "@workspace/ui/components/known-a11y-issues";

import { stubFetch } from "@/lib/test-support/fetch-stub";
import OrganizationsView from "./organizations-view";

const meta = {
  component: OrganizationsView,
  parameters: contrastKnownIssue232,
} satisfies Meta<typeof OrganizationsView>;

export default meta;

type Story = StoryObj<typeof meta>;

let showEmptyList: (() => void) | undefined;

/** A pending list does not tell the operator that no organizations exist. */
export const LoadingThenEmpty: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    stubFetch().mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          showEmptyList = () => resolve(Response.json([]));
        }),
    );

    return () => {
      showEmptyList = undefined;
      vi.unstubAllGlobals();
    };
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Organizations" }),
    ).toBeVisible();
    await expect(
      canvas.queryByText("No organizations yet"),
    ).not.toBeInTheDocument();

    if (showEmptyList === undefined) throw new Error("Expected a list request");

    showEmptyList();
    await expect(await canvas.findByText("No organizations yet")).toBeVisible();
  },
};

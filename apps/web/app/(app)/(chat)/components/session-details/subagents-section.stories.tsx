import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";

import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
} from "@workspace/ui/components/sidebar";

import type { SubagentResponse } from "@/lib/api/generated/models";

import { SubagentsSectionView } from "./subagents-section";

const subagent = (
  chatId: string,
  title: string,
  runStatus: SubagentResponse["runStatus"],
): SubagentResponse => ({
  chatId,
  title,
  runStatus,
  createdAt: "2026-12-31T00:00:00.000Z",
});

const meta = {
  title: "Chat/Session details/Subagents section",
  component: SubagentsSectionView,
  args: { subagents: [] },
  parameters: { layout: "fullscreen" },
  // The section's rows are sidebar menu rows, as in the details sidebar.
  decorators: [
    (Story) => (
      <SidebarProvider keyboardShortcut={null}>
        <Sidebar collapsible="none">
          <SidebarContent>
            <Story />
          </SidebarContent>
        </Sidebar>
      </SidebarProvider>
    ),
  ],
} satisfies Meta<typeof SubagentsSectionView>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Each state a subagent can be in. The words carry the state, so no row depends on its icon, and each row opens its Chat.
 *
 * @summary subagents in every state, each a link to its Chat
 */
export const States: Story = {
  tags: ["ai-generated"],
  args: {
    subagents: [
      subagent("s-1", "Check the three hosts", "running_model"),
      subagent("s-2", "Read the migration notes", "queued"),
      subagent("s-3", "Run the slow suite", "awaiting_jobs"),
      subagent("s-4", "Review the diff with fresh eyes", "completed"),
      subagent("s-5", "Draft the report", "cancelled"),
      subagent("s-6", "Search the archive", "failed"),
      subagent("s-7", "Compare both plans", "expired"),
    ],
  },
  play: async ({ canvas }) => {
    const rows = canvas.getAllByRole("link");
    await expect(rows.map((row) => row.textContent)).toEqual([
      "Check the three hostsRunning",
      "Read the migration notesRunning",
      "Run the slow suiteWaiting",
      "Review the diff with fresh eyesCompleted",
      "Draft the reportStopped",
      "Search the archiveFailed",
      "Compare both plansFailed",
    ]);
    await expect(rows[0]).toHaveAttribute("href", "/chat/s-1");
  },
};

/**
 * A Chat that has delegated nothing.
 *
 * @summary no subagents
 */
export const Empty: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No subagents yet")).toBeVisible();
    await expect(canvas.queryByRole("link")).toBeNull();
  },
};

/**
 * A failed read names itself and offers a retry.
 *
 * @summary the list could not be loaded
 */
export const LoadFailed: Story = {
  tags: ["ai-generated"],
  args: { error: "Network error", onRetry: fn() },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Subagents could not be loaded"),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(args.onRetry).toHaveBeenCalledOnce();
  },
};

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent } from "storybook/test";

import { contrastKnownIssue232 } from "@workspace/ui/components/known-a11y-issues";
import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
} from "@workspace/ui/components/sidebar";

import type { ChatLinkResponse } from "@/lib/api/generated/models";

import { ChangesSectionView } from "./changes-section";

const PR_URL = "https://github.com/usestead/stead/pull/1339";

const STATUS = {
  title: "feat(machines): experimental remote Machines",
  state: "OPEN",
  isDraft: false,
  additions: 23_332,
  deletions: 478,
  ci: { state: "PENDING", total: 42, passed: 40 },
} satisfies ChatLinkResponse["status"];

const link = (overrides: Partial<ChatLinkResponse> = {}): ChatLinkResponse => ({
  id: "link-1",
  url: PR_URL,
  number: 1339,
  origin: "tool",
  createdAt: "2026-12-19T10:00:00.000Z",
  status: STATUS,
  ...overrides,
});

const meta = {
  title: "Chat/Session details/Changes section",
  component: ChangesSectionView,
  args: {
    links: [],
    onAdd: fn(),
    onRemove: fn(),
  },
  parameters: { layout: "fullscreen" },
  // The section sits in the details sidebar, as in the app.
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
} satisfies Meta<typeof ChangesSectionView>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Use for a Chat with no links: the section shows no pull request row and the add control submits the typed URL.
 *
 * @summary No links, and the add control submits a URL
 */
export const NoLinks: Story = {
  tags: ["ai-generated"],
  play: async ({ args, canvas }) => {
    await expect(canvas.queryByRole("link")).toBeNull();
    await expect(canvas.getByText("No linked pull requests")).toBeVisible();
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Pull request URL" }),
      PR_URL,
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Link pull request" }),
    );
    await expect(args.onAdd).toHaveBeenCalledWith(PR_URL, expect.any(Function));
  },
};

/**
 * Use for a link whose pull request status `read` admitted: the title as plain text, the number, the line counts, and the CI rollup; the remove control names the link.
 *
 * @summary A linked pull request with its status
 */
export const Basic: Story = {
  tags: ["ai-generated"],
  // #232: the deleted-lines count uses `text-destructive`, the tracked
  // low-contrast token defect.
  parameters: contrastKnownIssue232,
  args: {
    links: [
      link({
        status: {
          ...STATUS,
          title: "<b>fix</b>: a title is text, not markup",
        },
      }),
    ],
  },
  play: async ({ args, canvas }) => {
    const row = canvas.getByRole("link", {
      name: "<b>fix</b>: a title is text, not markup",
    });

    await expect(row).toHaveAttribute("href", PR_URL);
    await expect(row).toHaveAttribute("rel", "noopener noreferrer");
    await expect(canvas.getByText("#1339")).toBeVisible();
    await expect(canvas.getByText("+23,332")).toBeVisible();
    await expect(canvas.getByText("CI 40/42")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Remove #1339" }));
    await expect(args.onRemove).toHaveBeenCalledWith("link-1");
  },
};

/**
 * Use for a link without status, such as with no GitHub token or when `read` refuses the URL: the row shows its URL and number.
 *
 * @summary A linked pull request without status
 */
export const WithoutStatus: Story = {
  tags: ["ai-generated"],
  args: { links: [link({ status: null })] },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("link", { name: PR_URL })).toBeVisible();
    await expect(canvas.getByText("#1339")).toBeVisible();
    await expect(canvas.queryByText(/^CI /)).toBeNull();
  },
};

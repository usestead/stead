import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import { expect } from "storybook/test";

import { AdministrationAccessDenied } from "./administration-access-denied";

const meta = {
  component: AdministrationAccessDenied,
  decorators: [
    (Story) => (
      <SidebarProvider>
        <Story />
      </SidebarProvider>
    ),
  ],
} satisfies Meta<typeof AdministrationAccessDenied>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Denied: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Access denied" }),
    ).toBeVisible();
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      "Contact the operator if you need access.",
    );
  },
};

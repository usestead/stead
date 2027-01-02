import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";

import { TaskTool } from "./task.js";

const CHAT_ID = "0190f5e2-7c1a-7b3e-9d4f-2a6b8c0d1e2f";

const meta = {
  component: TaskTool,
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
      title: "Check the three hosts",
      prompt: "List each host that is down, and since when.",
    },
    output: {
      status: "success",
      operation: "task",
      path: `chat://${CHAT_ID}`,
      title: "Check the three hosts",
    },
    errorText: undefined,
    state: "output-available" as const,
    renderChatLink: (chatId, title) => <a href={`/chat/${chatId}`}>{title}</a>,
  },
} satisfies Meta<typeof TaskTool>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A delegated task: the row names it, and the open row shows the prompt and leads to the subagent.
 *
 * @summary the task and a link to its subagent
 */
export const Delegated: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /task/iu }));
    await expect(canvas.getByText(/List each host/u)).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: "Check the three hosts" }),
    ).toHaveAttribute("href", `/chat/${CHAT_ID}`);
  },
};

/**
 * A refused call created no Chat, so the row shows the reason and no link.
 *
 * @summary a refusal has no subagent
 */
export const Refused: Story = {
  tags: ["ai-generated"],
  args: {
    output: undefined,
    errorText: "This Chat already has 8 subagents at work, which is the limit.",
    state: "output-error",
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /task/iu }));
    await expect(canvas.getByText(/already has 8 subagents/u)).toBeVisible();
    await expect(canvas.queryByRole("link")).toBeNull();
  },
};

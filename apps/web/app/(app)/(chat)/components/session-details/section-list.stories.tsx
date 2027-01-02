import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";

import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
} from "@workspace/ui/components/sidebar";

import { SectionList } from "./section-list";

const empty = (title: string) => ({ title, summary: null, content: null });

const meta = {
  title: "Chat/Session details/Section list",
  component: SectionList,
  args: {
    initialLayout: {
      order: ["environment", "jobs", "schedules", "context", "changes"],
      collapsed: [],
    },
    sections: {
      environment: empty("Environment"),
      jobs: empty("Jobs"),
      schedules: empty("Schedules"),
      context: empty("Context"),
      changes: empty("Changes"),
    },
  },
  parameters: { layout: "fullscreen" },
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
} satisfies Meta<typeof SectionList>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The sections in their default order, all open.
 *
 * @summary the session details section list
 */
export const Basic: Story = { tags: ["ai-generated"] };

/**
 * Rows that arrive after a read, as Environment's do with the git state. They
 * must not move what is already there, not even for one frame: a pointer
 * resting on a button loses its hover.
 *
 * @summary late rows leave the section's content in place
 */
export const ContentStaysPutWhileRowsArrive: Story = {
  tags: ["ai-generated"],
  render: function Render(args) {
    const [rows, setRows] = useState(1);

    return (
      <SectionList
        {...args}
        sections={{
          ...args.sections,
          environment: {
            title: "Environment",
            summary: null,
            content: (
              <>
                <button type="button" onClick={() => setRows(4)}>
                  Load rows
                </button>
                {Array.from({ length: rows }, (_, row) => (
                  <div key={row} className="h-8">
                    Row {row + 1}
                  </div>
                ))}
              </>
            ),
          },
        }}
      />
    );
  },
  play: async ({ canvas, userEvent }) => {
    const button = canvas.getByRole("button", { name: "Load rows" });
    const { top } = button.getBoundingClientRect();
    const moved: Array<number> = [];

    const observer = new MutationObserver(() => {
      const next = button.getBoundingClientRect().top;

      if (next !== top) moved.push(next);
    });

    observer.observe(button.closest("li")!, { attributeFilter: ["style"] });

    await userEvent.click(button);
    await expect(canvas.getByText("Row 4")).toBeVisible();

    // The layout animation writes its transform on the frames that follow.
    for (let frame = 0; frame < 5; frame += 1) {
      await new Promise(requestAnimationFrame);
    }

    observer.disconnect();

    await expect(moved).toEqual([]);
  },
};

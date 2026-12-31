import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";

import { scheduleItem } from "@/lib/services/chat/context-part-fixtures";

import { HostNoticePart } from "./job-notice-part";

const { payload } = scheduleItem.data;

const itemWith = (change: Partial<typeof payload>) => ({
  ...scheduleItem,
  data: { ...scheduleItem.data, payload: { ...payload, ...change } },
});

const meta = {
  component: HostNoticePart,
  tags: ["autodocs"],
  args: { part: scheduleItem },
  parameters: { layout: "padded" },
} satisfies Meta<typeof HostNoticePart>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The turn starts with the title of the schedule and the time it was planned for, in the zone of the schedule. The instruction and the text the model reads do not show.
 *
 * @summary the start of a turn that a schedule started
 */
export const Basic: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^Schedule:/u)).toHaveTextContent(
      "Schedule: Pull requests, planned for 2027-01-04 08:00 GMT+1",
    );
    await expect(canvas.queryByText(/model-facing text|Summarize/u)).toBeNull();
  },
};

/**
 * The model wrote the title, so markup in it is text.
 *
 * @summary a title with markup
 */
export const PlainText: Story = {
  tags: ["ai-generated"],
  args: {
    part: itemWith({ title: "<b>Daily</b> [report](x)" }),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^Schedule:/u)).toHaveTextContent(
      "Schedule: <b>Daily</b> [report](x), planned for 2027-01-04 08:00 GMT+1",
    );
    await expect(canvas.queryByRole("link")).toBeNull();
  },
};

/**
 * A zone that the browser does not know leaves the browser's own.
 *
 * @summary an unknown zone
 */
export const UnknownZone: Story = {
  tags: ["ai-generated"],
  args: { part: itemWith({ timeZone: "Mars/Base" }) },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^Schedule:/u)).toHaveTextContent(
      /^Schedule: Pull requests, planned for 2027-01-0/u,
    );
  },
};

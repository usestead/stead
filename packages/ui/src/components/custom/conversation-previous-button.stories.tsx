import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor } from "storybook/test";

import {
  Conversation,
  ConversationContent,
} from "@workspace/ui/components/ai-elements/conversation";
import { Message, MessageContent } from "@workspace/ui/components/message";

import { ConversationPreviousButton } from "./conversation-previous-button.js";

const meta = {
  component: ConversationPreviousButton,
  parameters: {
    layout: "padded",
    // The rows of this fixture hold only text. Rows in the app have actions, so
    // the keyboard reaches the scroll region there.
    a11y: {
      config: {
        rules: [{ id: "scrollable-region-focusable", enabled: false }],
      },
    },
  },
  tags: ["autodocs"],
  args: {
    selector: '[data-align="end"]',
    label: "Previous message",
  },
  render: (args) => (
    <div className="flex h-96 flex-col">
      <Conversation initial="instant" aria-label="Conversation transcript">
        <ConversationContent>
          <Message align="end">
            <MessageContent>
              <p>Which files did you change?</p>
            </MessageContent>
          </Message>
          <Message>
            <MessageContent>
              {Array.from({ length: 40 }, (_, line) => (
                <p key={line}>Line {line + 1} of a long reply</p>
              ))}
            </MessageContent>
          </Message>
        </ConversationContent>
        <ConversationPreviousButton {...args} />
      </Conversation>
    </div>
  ),
} satisfies Meta<typeof ConversationPreviousButton>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Whether the element is inside the visible part of the transcript. */
function isInView(element: HTMLElement) {
  const view = element.closest('[role="log"]')?.getBoundingClientRect();
  const { top, bottom } = element.getBoundingClientRect();

  return view !== undefined && top >= view.top && bottom <= view.bottom;
}

/**
 * Use it where one row can be much taller than the view. It appears when the
 * reader leaves the end, and it is gone when no matching row is above.
 *
 * @summary going back to the question above a long reply
 */
export const Basic: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas, args }) => {
    await expect(canvas.queryByRole("button")).toBeNull();
    // The transcript goes to its end first, and only then can a reader leave it.
    await waitFor(() =>
      expect(isInView(canvas.getByText("Line 40 of a long reply"))).toBe(true),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    canvas.getByText("Line 20 of a long reply").scrollIntoView();
    await userEvent.click(
      await canvas.findByRole("button", { name: args.label }),
    );
    await waitFor(() =>
      expect(isInView(canvas.getByText("Which files did you change?"))).toBe(
        true,
      ),
    );
    await waitFor(() => expect(canvas.queryByRole("button")).toBeNull());
  },
};

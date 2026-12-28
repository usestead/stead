import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, within } from "storybook/test";

import type { ChatDeliveryResponse } from "@/lib/api/generated/models";
import { PendingDeliveries } from "./pending-deliveries";

function item(
  id: string,
  mode: ChatDeliveryResponse["mode"],
  text: string,
): ChatDeliveryResponse {
  return {
    id,
    chatId: "chat-1",
    producer: "owner",
    mode,
    command: null,
    state: "pending",
    parts: [{ type: "text", text }],
    selector: "system:openai:model-one",
    permissionMode: "default",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

const meta = {
  component: PendingDeliveries,
  tags: ["autodocs"],
  args: {
    items: [],
    paused: false,
    hurryable: true,
    onSteerNow: fn(),
    onInterruptNow: fn(),
    onDelete: fn(),
    onEdit: fn(),
  },
  decorators: [
    (Story) => (
      <div className="w-full max-w-3xl">
        <Story />
      </div>
    ),
  ],
  parameters: { layout: "padded" },
} satisfies Meta<typeof PendingDeliveries>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A queue item offers every action: steer it now, interrupt now, edit, and
 * delete. Each action reports the item it belongs to.
 *
 * @summary queue rows offer Steer now, Interrupt now, Edit, and Delete
 */
export const QueueRow: Story = {
  tags: ["ai-generated"],
  args: { items: [item("q1", "queue", "summarise it afterwards")] },
  play: async ({ args, canvas, userEvent }) => {
    const row = within(canvas.getByRole("listitem"));
    await expect(row.getByText("Queued")).toBeVisible();

    await userEvent.click(row.getByRole("button", { name: /^Steer now/ }));
    await expect(args.onSteerNow).toHaveBeenCalledWith(args.items[0]);
    await userEvent.click(row.getByRole("button", { name: /^Interrupt now/ }));
    await expect(args.onInterruptNow).toHaveBeenCalledWith(args.items[0]);
    await userEvent.click(row.getByRole("button", { name: /^Edit/ }));
    await expect(args.onEdit).toHaveBeenCalledWith(args.items[0]);
    await userEvent.click(row.getByRole("button", { name: /^Delete/ }));
    await expect(args.onDelete).toHaveBeenCalledWith(args.items[0]);
  },
};

/**
 * A steer item is already on its way to the Run, so it offers Interrupt now,
 * Edit, and Delete, and no Steer now.
 *
 * @summary steer rows offer Interrupt now, Edit, and Delete
 */
export const SteerRow: Story = {
  tags: ["ai-generated"],
  args: { items: [item("s1", "steer", "use the other table")] },
  play: async ({ canvas }) => {
    const row = within(canvas.getByRole("listitem"));
    await expect(row.getByText("Steer")).toBeVisible();
    await expect(row.queryByRole("button", { name: /^Steer now/ })).toBeNull();
    await expect(
      row.getByRole("button", { name: /^Interrupt now/ }),
    ).toBeVisible();
  },
};

/**
 * A preview keeps the message's own line breaks instead of collapsing them
 * into one run-on line; the row still clamps it to two lines.
 *
 * @summary a multi-line item keeps its line breaks in the preview
 */
export const MultilineRow: Story = {
  tags: ["ai-generated"],
  args: {
    items: [item("s1", "steer", "use the other table\nthen re-run it")],
  },
  play: async ({ canvas }) => {
    const preview = within(canvas.getByRole("listitem")).getByText(
      /use the other table/,
    );

    await expect(preview.textContent).toBe(
      "use the other table\nthen re-run it",
    );
    await expect(getComputedStyle(preview).whiteSpace).toBe("pre-wrap");
  },
};

/**
 * An interrupt item is already stopping the step; the owner can still edit or
 * delete it before the Run delivers it.
 *
 * @summary interrupt rows offer Edit and Delete only
 */
export const InterruptRow: Story = {
  tags: ["ai-generated"],
  args: { items: [item("i1", "interrupt", "stop and do this")] },
  play: async ({ canvas }) => {
    const row = within(canvas.getByRole("listitem"));
    await expect(
      row.queryByRole("button", { name: /^Interrupt now/ }),
    ).toBeNull();
    await expect(row.queryByRole("button", { name: /^Steer now/ })).toBeNull();
    await expect(row.getByRole("button", { name: /^Edit/ })).toBeVisible();
    await expect(row.getByRole("button", { name: /^Delete/ })).toBeVisible();
  },
};

/**
 * Rows keep delivery order, and a message that is only attachments shows how
 * many.
 *
 * @summary rows keep order; an attachment-only item shows its count
 */
export const OrderedRows: Story = {
  tags: ["ai-generated"],
  args: {
    items: [
      item("s1", "steer", "first in line"),
      item("q1", "queue", "second in line"),
      {
        ...item("q2", "queue", ""),
        parts: [
          {
            type: "file",
            url: "media://0192f4a8-7c1e-7d3a-9b2f-3c4d5e6f7a8b",
            mediaType: "image/png",
          },
        ],
      },
    ],
  },
  play: async ({ canvas }) => {
    const rows = canvas.getAllByRole("listitem");
    await expect(rows).toHaveLength(3);
    await expect(rows[0]).toHaveTextContent("first in line");
    await expect(rows[1]).toHaveTextContent("second in line");
    await expect(rows[2]).toHaveTextContent("1 attachment");
    // Each row's buttons name their item, so rows stay apart.
    await expect(
      within(rows[0]!).getByRole("button", { name: "Edit: first in line" }),
    ).toBeVisible();
    await expect(
      within(rows[1]!).getByRole("button", { name: "Edit: second in line" }),
    ).toBeVisible();
  },
};

/**
 * No owner item of a paused queue starts a Run on its own, and the stack says so.
 *
 * @summary a paused queue is labelled
 */
export const Paused: Story = {
  tags: ["ai-generated"],
  args: {
    paused: true,
    items: [item("q1", "queue", "first"), item("q2", "queue", "second")],
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        /Paused — your queued items wait until you send or steer one/,
      ),
    ).toBeVisible();
  },
};

/**
 * No pending items, no stack.
 *
 * @summary an empty list renders nothing
 */
export const Empty: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("region")).toBeNull();
  },
};

/**
 * A job notice names its job and state, with delete as its only action.
 *
 * @summary a job notice names its job and state, with delete as its only action
 */
export const JobNotice: Story = {
  args: {
    paused: true,
    items: [
      {
        ...item("notice-1", "notice", ""),
        producer: "job",
        parts: [],
        job: "job://bash-7",
        jobState: "failed",
      },
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    const row = within(canvas.getByRole("listitem"));
    await expect(row.getByText("job://bash-7 failed")).toBeVisible();
    await expect(row.queryByRole("button", { name: /^Steer now/ })).toBeNull();
    await expect(
      row.queryByRole("button", { name: /^Interrupt now/ }),
    ).toBeNull();
    await expect(row.queryByRole("button", { name: /^Edit/ })).toBeNull();
    await expect(canvas.queryByText(/^Paused/)).toBeNull();
    await userEvent.click(row.getByRole("button", { name: /^Delete/ }));
    await expect(args.onDelete).toHaveBeenCalledWith(args.items[0]);
  },
};

function chatMessage(
  id: string,
  senderTitle: string | null,
  messageKind: ChatDeliveryResponse["messageKind"] = "written",
): ChatDeliveryResponse {
  return {
    id,
    chatId: "chat-1",
    producer: "chat",
    mode: "chat",
    messageKind,
    senderLocator: "chat://3f9b2ab7-8ba1-4f34-9a4e-0f6e3f6a2b10",
    senderTitle,
    command: null,
    state: "pending",
    parts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

/**
 * A message from another Chat waits for a Run that can take it. The owner can
 * delete it, and has no way to hurry or edit it. It is not part of the owner's
 * queue, so a paused queue gets no label for it.
 *
 * @summary a message from another Chat names its sender, with delete only
 */
export const ChatMessage: Story = {
  args: { paused: true, items: [chatMessage("c1", "Release planning")] },
  play: async ({ args, canvas, userEvent }) => {
    const row = within(canvas.getByRole("listitem"));
    await expect(row.getByText("Message")).toBeVisible();
    await expect(row.getByText("From Release planning")).toBeVisible();
    await expect(canvas.queryByText(/^Paused/)).toBeNull();

    const remove = row.getByRole("button", {
      name: "Delete: From Release planning",
    });

    await expect(row.getAllByRole("button")).toEqual([remove]);
    await userEvent.click(remove);
    await expect(args.onDelete).toHaveBeenCalledWith(args.items[0]);
  },
};

/**
 * The title is the one the sender Chat had when it sent the message: a
 * placeholder for a Chat without one, and plain text for any markup in it.
 *
 * @summary an untitled sender Chat, and a title that holds markup
 */
export const ChatMessageTitles: Story = {
  args: {
    items: [chatMessage("c1", null), chatMessage("c2", "<b>Plan</b> **now**")],
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("From Untitled Chat")).toBeVisible();
    await expect(canvas.getByText("From <b>Plan</b> **now**")).toBeVisible();
    await expect(canvasElement.querySelector("b, strong")).toBeNull();
  },
};

/**
 * A final reply and a failure notice wait as a written message does. Each row
 * says what it is and names the Chat that it comes from, with delete only.
 *
 * @summary a fallback relay and a failure notice name their Chat
 */
export const ChatAnswers: Story = {
  args: {
    items: [
      chatMessage("c1", "Release planning", "relay"),
      chatMessage("c2", "<b>Plan</b>", "failure"),
    ],
  },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await expect(
      canvas.getByText("Final reply from Release planning"),
    ).toBeVisible();
    await expect(
      canvas.getByText("The Run in <b>Plan</b> did not complete"),
    ).toBeVisible();
    await expect(canvasElement.querySelector("b")).toBeNull();

    const relay = canvas.getByRole("button", {
      name: "Delete: Final reply from Release planning",
    });

    const failure = canvas.getByRole("button", {
      name: "Delete: The Run in <b>Plan</b> did not complete",
    });

    await expect(canvas.getAllByRole("button")).toEqual([relay, failure]);
    await userEvent.click(failure);
    await expect(args.onDelete).toHaveBeenCalledWith(args.items[1]);
  },
};

/**
 * A `/compact` item is labelled Compact and offers every owner action: Steer
 * now and Interrupt now compact at the next step boundary of the live Run.
 *
 * @summary compact rows offer every owner action
 */
export const CompactRow: Story = {
  tags: ["ai-generated"],
  args: {
    items: [{ ...item("c1", "queue", "/compact"), command: "compact" }],
  },
  play: async ({ canvas }) => {
    const row = within(canvas.getByRole("listitem"));
    await expect(row.getByText("Compact")).toBeVisible();
    await expect(row.getByRole("button", { name: /^Steer now/ })).toBeVisible();
    await expect(
      row.getByRole("button", { name: /^Interrupt now/ }),
    ).toBeVisible();
    await expect(row.getByRole("button", { name: /^Edit/ })).toBeVisible();
  },
};

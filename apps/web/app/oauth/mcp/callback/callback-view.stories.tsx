import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, within } from "storybook/test";

import { contrastKnownIssue232 } from "@workspace/ui/components/known-a11y-issues";

import { encodeCompletionValue } from "@/lib/services/mcp-oauth/completion-value";
import { CallbackView } from "./callback-view";

const meta = {
  component: CallbackView,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof CallbackView>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A callback that held a code, a state and an issuer. */
export const Ready: Story = {
  tags: ["ai-generated"],
  args: {
    state: {
      kind: "ready",
      value: encodeCompletionValue({
        code: "authorization-code",
        state: "i.login-state",
        iss: "https://auth.example.com",
      }),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByLabelText("Completion value")).toHaveAttribute(
      "readonly",
    );
    await expect(canvas.getByRole("button", { name: "Copy" })).toBeVisible();
  },
};

/** A callback that was oversized, repeated `iss`, or lacked a code or state. */
export const Invalid: Story = {
  tags: ["ai-generated"],
  // #232: the destructive Alert description (text-destructive/90 on the card)
  // is 4.49:1, a token defect in the shared Alert; suppress only color-contrast.
  parameters: contrastKnownIssue232,
  args: { state: { kind: "invalid" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByText("This callback cannot be used"),
    ).toBeVisible();
    await expect(canvas.queryByLabelText("Completion value")).toBeNull();
  },
};

/** The authorization server answered with an `error` parameter. */
export const AuthorizationError: Story = {
  tags: ["ai-generated"],
  // #232: the destructive Alert description (text-destructive/90 on the card)
  // is 4.49:1, a token defect in the shared Alert; suppress only color-contrast.
  parameters: contrastKnownIssue232,
  args: { state: { kind: "error" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("Authorization failed")).toBeVisible();
    await expect(canvas.queryByLabelText("Completion value")).toBeNull();
  },
};

/** The server HTML: before the browser has read the callback. */
export const Pending: Story = {
  tags: ["ai-generated"],
  args: { state: { kind: "pending" } },
};

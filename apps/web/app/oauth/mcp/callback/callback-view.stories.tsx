import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";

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

/** The API completed an owner login that started from a Workspace entry. */
export const OwnerConnected: Story = {
  tags: ["ai-generated"],
  args: {
    state: {
      kind: "connected",
      serverName: "docs",
      chatId: "00000000-0000-4000-8000-000000000001",
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const link = canvas.getByRole("link", { name: "Back to the Chat" });

    await expect(canvas.getByText("docs is connected.")).toBeVisible();
    await expect(link).toHaveAttribute(
      "href",
      "/chat/00000000-0000-4000-8000-000000000001",
    );
    await expect(canvas.queryByLabelText("Completion value")).toBeNull();

    // The browser must load the Chat as a new document: a client-side
    // navigation would keep this page's Content-Security-Policy.
    const leaving = new Promise<boolean>((resolve) => {
      window.addEventListener(
        "click",
        (event) => {
          resolve(!event.defaultPrevented);
          event.preventDefault();
        },
        { once: true },
      );
    });

    await userEvent.click(link);
    await expect(await leaving).toBe(true);
  },
};

/** No session, no login of this session, or any other failure of an owner login. */
export const OwnerFailed: Story = {
  tags: ["ai-generated"],
  parameters: contrastKnownIssue232,
  args: { state: { kind: "failed" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByText(
        "Check that you are signed in to Stead, then select Connect again.",
      ),
    ).toBeVisible();
    await expect(canvas.queryByLabelText("Completion value")).toBeNull();
  },
};

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";

import { jsonResponse } from "@/lib/test-support/fetch-responses";
import ChangePasswordPage from "./page";

const meta = {
  title: "Settings/Change Password",
  component: ChangePasswordPage,
  parameters: { layout: "padded" },
  beforeEach: () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url);

      if (pathname === "/auth/v1/me") {
        return jsonResponse({ id: "owner", email: "owner@example.com" });
      }

      if (pathname === "/auth/v1/password") {
        return jsonResponse({ message: "Current password is incorrect" }, 400);
      }

      throw new Error(`unrouted fetch in story: ${pathname}`);
    };

    return () => {
      globalThis.fetch = originalFetch;
    };
  },
} satisfies Meta<typeof ChangePasswordPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByLabelText("Current password"),
    ).toHaveAttribute("autocomplete", "current-password");
    await expect(
      canvas.getByLabelText("New password", { exact: true }),
    ).toHaveAttribute("autocomplete", "new-password");
    await expect(canvas.getByLabelText("Confirm new password")).toHaveAttribute(
      "autocomplete",
      "new-password",
    );
  },
};

export const NoWebLocks: Story = {
  beforeEach: () => {
    const before = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: undefined,
    });

    return () => {
      if (before) Object.defineProperty(navigator, "locks", before);
      else Reflect.deleteProperty(navigator, "locks");
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText(/Open Stead over HTTPS or on localhost/),
    ).toBeVisible();
    await expect(
      canvas.queryByLabelText("Current password"),
    ).not.toBeInTheDocument();
  },
};

export const IncorrectPassword: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(
      await canvas.findByLabelText("Current password"),
      "incorrect-example",
    );
    await userEvent.type(
      canvas.getByLabelText("New password", { exact: true }),
      "replacement-example",
    );
    await userEvent.type(
      canvas.getByLabelText("Confirm new password"),
      "replacement-example",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Change password" }),
    );
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Current password is incorrect.",
    );
  },
};

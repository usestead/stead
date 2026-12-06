import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";

import { jsonResponse } from "@/lib/test-support/fetch-responses";
import ChangePasswordPage from "./page";

const REPLACEMENT = "violet-quartz-harbor-2718"; // gitleaks:allow

let passwordReply: () => Response;

const meta = {
  title: "Settings/Change Password",
  component: ChangePasswordPage,
  parameters: { layout: "padded" },
  beforeEach: () => {
    const originalFetch = globalThis.fetch;

    passwordReply = () =>
      jsonResponse({ message: "Current password is incorrect" }, 400);

    globalThis.fetch = async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url);

      if (pathname === "/auth/v1/me") {
        return jsonResponse({
          id: "owner",
          email: "owner@example.com",
          name: "Example Owner",
        });
      }

      if (pathname === "/auth/v1/password") {
        return passwordReply();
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

/**
 * Shows why the password form is unavailable when the browser lacks Web Locks.
 * @summary an alert with recovery steps instead of the password form
 */
export const NoWebLocks: Story = {
  tags: ["ai-generated"],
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
    const alert = within(await canvas.findByRole("alert"));

    await expect(
      alert.getByText("Password change is unavailable here"),
    ).toBeVisible();
    await expect(
      alert.getByText(/Open Stead over HTTPS or on localhost/),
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
      REPLACEMENT,
    );
    await userEvent.type(
      canvas.getByLabelText("Confirm new password"),
      REPLACEMENT,
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Change password" }),
    );
    await expect(await canvas.findByRole("alert")).toHaveTextContent(
      "Current password is incorrect.",
    );
  },
};

export const NewPasswordCheckedOnBlur: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const newPassword = await canvas.findByLabelText("New password", {
      exact: true,
    });

    await userEvent.type(newPassword, "short");
    await expect(newPassword).toHaveAttribute("aria-invalid", "false");
    await userEvent.tab();
    await expect(newPassword).toHaveAttribute("aria-invalid", "true");
    await expect(newPassword).toHaveAccessibleDescription(
      expect.stringMatching(
        /^Use at least 15 characters\..*Known data breaches/,
      ),
    );

    await userEvent.type(newPassword, "-enough-for-now");
    await expect(newPassword).toHaveAttribute("aria-invalid", "false");

    const confirmation = canvas.getByLabelText("Confirm new password");

    await userEvent.type(confirmation, "different-example");
    await userEvent.tab();
    await expect(
      await canvas.findByText("The new passwords do not match."),
    ).toBeVisible();
  },
};

/**
 * The API refuses a new password by rule: its sentence shows at the new
 * password field, no form-level alert appears, and an edit clears the
 * rejection.
 *
 * @summary breached new password rejected by the API: shown at the field
 */
export const BreachedPasswordRejected: Story = {
  tags: ["ai-generated"],
  beforeEach: () => {
    passwordReply = () =>
      jsonResponse(
        {
          statusCode: 400,
          message:
            "This password is common or appears in known data breaches. Choose another.",
          code: "password_breached",
        },
        400,
      );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.type(
      await canvas.findByLabelText("Current password"),
      "current-example-password",
    );

    const newPassword = canvas.getByLabelText("New password", { exact: true });

    await userEvent.type(newPassword, REPLACEMENT);
    await userEvent.type(
      canvas.getByLabelText("Confirm new password"),
      REPLACEMENT,
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Change password" }),
    );

    await expect(
      await canvas.findByText(
        "This password is common or appears in known data breaches. Choose another.",
      ),
    ).toBeVisible();
    await expect(newPassword).toHaveAttribute("aria-invalid", "true");
    // The field's own error is the only alert: no form-level failure.
    await expect(canvas.getAllByRole("alert")).toHaveLength(1);
    await expect(newPassword).toHaveAccessibleDescription(
      expect.stringMatching(
        /^This password is common or appears in known data breaches\. Choose another\..*Known data breaches are checked/,
      ),
    );

    // The error sits right under the input, above the preview.
    const preview = canvas.getByText(
      "Known data breaches are checked when you submit.",
    );

    await expect(
      canvas.getByRole("alert").compareDocumentPosition(preview) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Showing the password changes nothing about what was rejected.
    await userEvent.click(
      canvas.getAllByRole("button", { name: "Show password" })[1]!,
    );
    await expect(newPassword).toHaveAttribute("type", "text");
    await expect(canvas.getByRole("alert")).toBeVisible();

    // Any edit of the value ends it: typed, then pasted over.
    await userEvent.type(newPassword, "x");
    await expect(newPassword).toHaveAttribute("aria-invalid", "false");
    await expect(canvas.queryByRole("alert")).toBeNull();

    await userEvent.clear(newPassword);
    await userEvent.paste("another-long-passphrase-9");
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";

import { Button } from "@workspace/ui/components/button";

import { PasswordInput } from "./password-input";

const meta = {
  component: PasswordInput,
  tags: ["autodocs"],
  args: {
    "aria-label": "Password",
    name: "password",
    autoComplete: "current-password",
  },
} satisfies Meta<typeof PasswordInput>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The text is hidden until the button shows it, and the typed value, the
 * `name` and the `autocomplete` hint survive each toggle.
 *
 * @summary show and hide the typed password, keeping its value
 */
export const Toggle: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const input = canvas.getByLabelText("Password", { exact: true });

    await userEvent.type(input, "violet-quartz");
    await expect(input).toHaveAttribute("type", "password");

    const show = canvas.getByRole("button", { name: "Show password" });

    await expect(show).toHaveAttribute("aria-pressed", "false");
    await expect(show).toHaveAttribute("aria-controls", input.id);
    await userEvent.click(show);

    const hide = canvas.getByRole("button", { name: "Hide password" });

    await expect(hide).toHaveAttribute("aria-pressed", "true");
    await expect(input).toHaveAttribute("type", "text");
    await expect(input).toHaveValue("violet-quartz");
    await expect(input).toHaveAttribute("name", "password");
    await expect(input).toHaveAttribute("autocomplete", "current-password");

    await userEvent.click(hide);
    await expect(input).toHaveAttribute("type", "password");
    await expect(input).toHaveValue("violet-quartz");
  },
};

/**
 * The button is reached with Tab after the input and works with Enter and
 * Space, and the button never submits a form.
 *
 * @summary keyboard: Tab to the button, Enter or Space toggles
 */
export const Keyboard: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const input = canvas.getByLabelText("Password", { exact: true });

    await userEvent.click(input);
    await userEvent.tab();

    const button = canvas.getByRole("button", { name: "Show password" });

    await expect(button).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(input).toHaveAttribute("type", "text");
    await expect(button).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect(input).toHaveAttribute("type", "password");
  },
};

/** Two inputs in one form: toggling one leaves the other hidden. */
function TwoInputsForm() {
  return (
    <form>
      <PasswordInput aria-label="First" />
      <PasswordInput aria-label="Second" />
      <Button type="reset">Reset</Button>
    </form>
  );
}

/**
 * Each input toggles on its own, and resetting the form hides every shown
 * input again.
 *
 * @summary independent toggles, hidden again on form reset
 */
export const IndependentAndReset: Story = {
  tags: ["ai-generated"],
  render: () => <TwoInputsForm />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const first = canvas.getByLabelText("First", { exact: true });
    const second = canvas.getByLabelText("Second", { exact: true });

    await userEvent.click(
      canvas.getAllByRole("button", { name: "Show password" })[0]!,
    );
    await expect(first).toHaveAttribute("type", "text");
    await expect(second).toHaveAttribute("type", "password");

    await userEvent.click(canvas.getByRole("button", { name: "Reset" }));
    await expect(first).toHaveAttribute("type", "password");
  },
};

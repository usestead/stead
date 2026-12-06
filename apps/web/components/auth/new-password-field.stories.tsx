import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";

import { Button } from "@workspace/ui/components/button";

import { accountWords } from "@/lib/services/auth/password-policy";

import { NewPasswordField } from "./new-password-field";

const WORDS = accountWords("leon0399@example.com", "Leo Example");

const meta = {
  component: NewPasswordField,
  tags: ["autodocs"],
  args: { accountWords: WORDS, "aria-label": "New password" },
} satisfies Meta<typeof NewPasswordField>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Before anything is typed the preview states the minimum and that breaches
 * are checked on submit. It shows no strength bar and no character-class
 * checklist.
 *
 * @summary empty field: the length rule and the breach notice
 */
export const Empty: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Use at least 15 characters.")).toBeVisible();
    await expect(
      canvas.getByText("Known data breaches are checked when you submit."),
    ).toBeVisible();
    await expect(canvas.queryByText("Strong")).toBeNull();
    await expect(
      canvas.getByLabelText("New password"),
    ).toHaveAccessibleDescription(
      expect.stringContaining("Use at least 15 characters."),
    );
  },
};

/**
 * The count of characters still needed follows each keystroke, in code
 * points: an emoji is one character.
 *
 * @summary short password: the characters still needed
 */
export const NeedsMoreCharacters: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const input = canvas.getByLabelText("New password");

    await userEvent.type(input, "0123456789");
    await expect(canvas.getByText("Needs 5 more characters.")).toBeVisible();

    await userEvent.type(input, "😀😀😀😀");
    await expect(canvas.getByText("Needs 1 more character.")).toBeVisible();

    await userEvent.type(input, "x");
    await expect(canvas.getByText("Length requirement met.")).toBeVisible();
  },
};

/**
 * The estimate loads on first focus, then rates a long random passphrase
 * strong. A password built from the account's own email word rates weak, even
 * though it is long enough.
 *
 * @summary strength bar: a passphrase against an account word
 */
export const StrengthEstimate: Story = {
  tags: ["ai-generated"],
  play: async ({ canvas }) => {
    const input = canvas.getByLabelText("New password");

    await userEvent.click(input);
    await userEvent.type(input, "violet-quartz-harbor-2718");

    await expect(await canvas.findByText("Strong")).toBeVisible();

    await userEvent.clear(input);
    await userEvent.type(input, "leon0399leon0399");

    await expect(await canvas.findByText("Very weak")).toBeVisible();
    await expect(canvas.queryByText("Strong")).toBeNull();
  },
};

/** The preview follows the form's own reset, which fires no change event. */
function ResettableForm() {
  return (
    <form>
      <NewPasswordField accountWords={WORDS} aria-label="New password" />
      <Button type="reset">Reset</Button>
    </form>
  );
}

/**
 * Resetting the form clears the field and its preview back to the empty
 * state.
 *
 * @summary form reset: the preview returns to empty
 */
export const ClearsOnFormReset: Story = {
  tags: ["ai-generated"],
  render: () => <ResettableForm />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.type(canvas.getByLabelText("New password"), "short");
    await expect(canvas.getByText("Needs 10 more characters.")).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Reset" }));

    await expect(canvas.getByText("Use at least 15 characters.")).toBeVisible();
  },
};

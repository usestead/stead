import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { SidebarProvider } from "@workspace/ui/components/sidebar";
import { expect, within } from "storybook/test";

import { SectionPage } from "@/app/shell/section-rail";

import { SettingsHeader, SettingsRail } from "./settings-chrome";

/** The Settings area around one section page: its section rail, the
 *  breadcrumb header, and the page frame, as the area's layout composes them
 *  (without the main rail, which has its own stories). */
function SettingsArea({
  title = "Appearance",
  description = "Theme and fonts, for this browser.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <SidebarProvider className="min-h-0">
      <SettingsRail />
      <div className="flex min-w-0 flex-1 flex-col">
        <SettingsHeader />
        <SectionPage title={title} description={description}>
          <p>Section content.</p>
        </SectionPage>
      </div>
    </SidebarProvider>
  );
}

const meta = {
  component: SettingsArea,
  tags: ["autodocs"],
  parameters: {
    layout: "fullscreen",
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/settings/appearance" },
    },
  },
} satisfies Meta<typeof SettingsArea>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The rail groups the sections by what they govern, marks the open one, and
 * lists unbuilt ones as "soon"; the breadcrumb reads "Settings › Appearance"
 * with the section as the current page, in regular weight; the page carries
 * the section's heading.
 *
 * @summary the Settings rail, breadcrumb and page frame on desktop
 */
export const Desktop: Story = {
  tags: ["ai-generated"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    for (const group of ["Account", "Preferences", "Assistant", "Workspace"]) {
      await expect(canvas.getByText(group)).toBeVisible();
    }

    const appearance = canvas.getByRole("link", { name: "Appearance" });

    await expect(appearance).toHaveAttribute("href", "/settings/appearance");
    await expect(appearance).toHaveAttribute("data-active");
    await expect(
      canvas.getByRole("link", { name: "Account & security" }),
    ).not.toHaveAttribute("data-active");
    await expect(
      canvas.getByRole("link", { name: "Keyboard shortcuts" }),
    ).toHaveAttribute("href", "/settings/shortcuts");

    const trail = canvas.getByRole("navigation", { name: "breadcrumb" });

    // The phone's section picker in the same trail also names the section;
    // CSS hides it at this width.
    const current = within(trail).getByText("Appearance", {
      selector: '[data-slot="breadcrumb-page"]',
    });

    await expect(within(trail).getByText("Settings")).toBeVisible();
    await expect(current).toHaveAttribute("aria-current", "page");
    await expect(getComputedStyle(current).fontWeight).toBe("400");

    await expect(
      canvas.getByRole("heading", { name: "Appearance", level: 1 }),
    ).toBeVisible();
  },
};

/**
 * On the password page, a sub-page of Account & security, the trail has a
 * third step: "Settings › Account & security › Change password". The section
 * links back to its own page, and the page is the current step.
 *
 * @summary the breadcrumb on a sub-page: the section links, the page is current
 */
export const SubPage: Story = {
  tags: ["ai-generated"],
  args: {
    title: "Change password",
    description: "Changing your password signs out your other sessions.",
  },
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/settings/account/password" },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trail = canvas.getByRole("navigation", { name: "breadcrumb" });

    const section = within(trail).getByRole("link", {
      name: "Account & security",
    });

    await expect(section).toHaveAttribute("href", "/settings/account");

    const current = within(trail).getByText("Change password");

    await expect(current).toHaveAttribute("aria-current", "page");
    // The rail keeps the section open while its sub-page is.
    await expect(
      canvas.getAllByRole("link", { name: "Account & security" })[0],
    ).toHaveAttribute("data-active");
  },
};

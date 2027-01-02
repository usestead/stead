import {
  BrainIcon,
  CalendarClockIcon,
  FlagIcon,
  HeartIcon,
  KeyboardIcon,
  PaletteIcon,
  PlugIcon,
  ServerIcon,
  SettingsIcon,
  SmartphoneIcon,
  SparklesIcon,
  UserIcon,
} from "lucide-react";

import type { SectionArea } from "@/app/shell/section-rail";

/** The owner's own settings, by what they govern: the account, how the
 *  app looks and responds to keys, what the assistant knows, and where it
 *  works. Unbuilt sections are visible "soon" rows. */
export const SETTINGS_AREA: SectionArea = {
  title: "Settings",
  icon: SettingsIcon,
  groups: [
    {
      label: "Account",
      sections: [
        {
          key: "account",
          label: "Account & security",
          icon: UserIcon,
          href: "/settings/account",
          pages: [
            { href: "/settings/account/password", label: "Change password" },
          ],
        },
      ],
    },
    {
      label: "Preferences",
      sections: [
        {
          key: "appearance",
          label: "Appearance",
          icon: PaletteIcon,
          href: "/settings/appearance",
        },
        {
          key: "shortcuts",
          label: "Keyboard shortcuts",
          icon: KeyboardIcon,
          href: "/settings/shortcuts",
        },
        {
          key: "install",
          label: "Install Stead",
          icon: SmartphoneIcon,
          href: "/settings/install",
        },
        {
          key: "wellbeing",
          label: "Wellbeing",
          icon: HeartIcon,
          href: "/settings/wellbeing",
        },
      ],
    },
    {
      label: "Assistant",
      sections: [
        {
          key: "personalization",
          label: "Personalization",
          icon: SparklesIcon,
          href: "/settings/personalization",
        },
        {
          key: "memory",
          label: "Memory",
          icon: BrainIcon,
          href: "/settings/memory",
        },
        {
          key: "schedules",
          label: "Schedules",
          icon: CalendarClockIcon,
          href: "/settings/schedules",
        },
        {
          key: "reports",
          label: "Reports",
          icon: FlagIcon,
          href: "/settings/reports",
        },
      ],
    },
    {
      label: "Workspace",
      sections: [
        {
          key: "machines",
          label: "Machines",
          icon: ServerIcon,
          href: "/settings/machines",
        },
        {
          key: "mcp-servers",
          label: "MCP servers",
          icon: PlugIcon,
          href: "/settings/mcp-servers",
        },
      ],
    },
  ],
};

import type { Metadata } from "next";

import { SectionPage } from "@/app/shell/section-rail";

import { McpServersSection } from "../components/mcp-servers-section";

export const metadata: Metadata = { title: "MCP servers" };

export default function McpServersSettingsPage() {
  return (
    <SectionPage
      title="MCP servers"
      description="Remote servers whose tools the assistant can use in your Chats."
    >
      <McpServersSection />
    </SectionPage>
  );
}

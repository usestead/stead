import type { Metadata } from "next";
import { Suspense } from "react";

import { SectionPage } from "@/app/shell/section-rail";
import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchOwnerMcpSettings } from "@/lib/services/page-prefetch";

import {
  McpServersSection,
  McpServersSectionLoading,
} from "../components/mcp-servers-section";

export const metadata: Metadata = { title: "MCP servers" };

export default function McpServersSettingsPage() {
  return (
    <SectionPage
      title="MCP servers"
      description="Remote servers whose tools the assistant can use in your Chats."
    >
      <Suspense fallback={<McpServersSectionLoading />}>
        <PrefetchBoundary prefetch={prefetchOwnerMcpSettings}>
          <McpServersSection />
        </PrefetchBoundary>
      </Suspense>
    </SectionPage>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionPage } from "@/app/shell/section-rail";
import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchMemory } from "@/lib/services/page-prefetch";

import {
  MemorySection,
  MemorySectionLoading,
} from "../components/memory-section";

export const metadata: Metadata = { title: "Memory" };

export default function MemorySettingsPage() {
  return (
    <SectionPage
      title="Memory"
      description="Choose whether the assistant may use details from your recent chats."
    >
      <Suspense fallback={<MemorySectionLoading />}>
        <PrefetchBoundary prefetch={prefetchMemory}>
          <MemorySection />
        </PrefetchBoundary>
      </Suspense>
    </SectionPage>
  );
}

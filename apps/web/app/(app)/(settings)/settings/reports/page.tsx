import type { Metadata } from "next";
import { Suspense } from "react";

import { SectionPage } from "@/app/shell/section-rail";
import { ReportListSkeleton } from "@/components/reports/report-list";
import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchReports } from "@/lib/services/page-prefetch";

import { ReportsSection } from "../components/reports-section";

export const metadata: Metadata = { title: "Reports" };

export default function ReportsSettingsPage() {
  return (
    <SectionPage
      title="Reports"
      description="Problems with Stead that the assistant noticed in your Chats. It can be mistaken. Administrators can read these too."
    >
      <Suspense fallback={<ReportListSkeleton />}>
        <PrefetchBoundary prefetch={prefetchReports}>
          <ReportsSection />
        </PrefetchBoundary>
      </Suspense>
    </SectionPage>
  );
}

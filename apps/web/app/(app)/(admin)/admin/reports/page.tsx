import { Suspense } from "react";

import { ReportListSkeleton } from "@/components/reports/report-list";
import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchAdministrationReports } from "@/lib/services/page-prefetch";

import { AdministrationPage } from "../components/administration-page";
import ReportsView, { ReportsFrame } from "./reports-view";

export default function Page() {
  return (
    <AdministrationPage>
      <Suspense
        fallback={
          <ReportsFrame>
            <ReportListSkeleton />
          </ReportsFrame>
        }
      >
        <PrefetchBoundary prefetch={prefetchAdministrationReports}>
          <ReportsView />
        </PrefetchBoundary>
      </Suspense>
    </AdministrationPage>
  );
}

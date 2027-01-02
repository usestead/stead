import type { Metadata } from "next";
import { Suspense } from "react";

import { SectionPage } from "@/app/shell/section-rail";
import { PrefetchBoundary } from "@/lib/api/server-prefetch";
import { prefetchSchedules } from "@/lib/services/page-prefetch";

import {
  SchedulesSection,
  SchedulesSectionLoading,
} from "../components/schedules-section";

export const metadata: Metadata = { title: "Schedules" };

export default function SchedulesSettingsPage() {
  return (
    <SectionPage
      title="Schedules"
      description="What the assistant does at a time that you asked for. Each schedule starts a Run in its own Chat, with nobody present."
    >
      <Suspense fallback={<SchedulesSectionLoading />}>
        <PrefetchBoundary prefetch={prefetchSchedules}>
          <SchedulesSection />
        </PrefetchBoundary>
      </Suspense>
    </SectionPage>
  );
}

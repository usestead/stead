"use client";

import { CalendarClockIcon } from "lucide-react";

import { Skeleton } from "@workspace/ui/components/skeleton";

import { ScheduleList } from "@/components/schedules/schedule-list";
import type { ScheduleResponse } from "@/lib/api/generated/models";
import { useChatSchedules } from "@/lib/services/schedules/queries";

import { JobsLoadError } from "./job-display";
import type { SectionView } from "./section-list";

function schedulesSummary(count: number): string {
  if (count === 0) return "No schedules";

  return count === 1 ? "1 schedule" : `${String(count)} schedules`;
}

/** The Schedules section: the schedules of the open Chat. */
export function useSchedulesSection(
  chatId: string,
  enabled: boolean,
): SectionView {
  const query = useChatSchedules(chatId, enabled);
  const schedules = query.data?.items ?? [];

  return {
    title: "Schedules",
    summary: schedulesSummary(schedules.length),
    content: (
      <SchedulesSectionView
        // The list holds a change and its failure: another Chat starts anew.
        key={chatId}
        schedules={schedules}
        loading={query.isPending && enabled}
        error={query.data === undefined ? query.error?.message : undefined}
        onRetry={() => void query.refetch()}
      />
    ),
  };
}

function SchedulesLoading() {
  return (
    <output
      className="flex flex-col gap-2 px-3 py-3"
      aria-label="Loading schedules"
    >
      <Skeleton className="h-4 w-3/5" />
      <Skeleton className="h-3 w-4/5" />
      <Skeleton className="h-3 w-2/3" />
    </output>
  );
}

/** The schedules of the Chat, or the one line that stands in for them. */
export function SchedulesSectionView({
  schedules,
  loading = false,
  error,
  onRetry,
}: {
  schedules: ReadonlyArray<ScheduleResponse>;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
}) {
  if (loading) return <SchedulesLoading />;

  if (error !== undefined) {
    return (
      <JobsLoadError
        error={error}
        onRetry={onRetry}
        label="Schedules could not be loaded"
      />
    );
  }

  if (schedules.length === 0) {
    return (
      <p className="flex h-8 items-center gap-2 px-2 text-sm text-muted-foreground">
        <CalendarClockIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate">No schedules yet</span>
      </p>
    );
  }

  return <ScheduleList schedules={schedules} />;
}

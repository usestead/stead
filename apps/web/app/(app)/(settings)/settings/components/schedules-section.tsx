"use client";

import Link from "next/link";
import { CalendarClockIcon } from "lucide-react";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";

import { ScheduleList } from "@/components/schedules/schedule-list";
import type { OwnedScheduleResponse } from "@/lib/api/generated/models";
import { useSchedulesQuery } from "@/lib/services/schedules/queries";

/** The Chat that the schedule belongs to, where its Runs start. */
function SourceChat({ schedule }: { schedule: OwnedScheduleResponse }) {
  return (
    <Link
      href={`/chat/${schedule.chatId}`}
      className="underline underline-offset-4 hover:text-foreground"
    >
      {schedule.chatTitle ?? "Untitled Chat"}
    </Link>
  );
}

function EmptySchedules() {
  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center">
      <CalendarClockIcon
        aria-hidden="true"
        className="mb-1 size-8 text-muted-foreground"
      />
      <p className="text-sm font-medium">No schedules yet</p>
      <p className="max-w-sm text-sm text-balance text-muted-foreground">
        Ask for a reminder or a regular report in a Chat, such as &quot;every
        weekday at 8, summarize my open pull requests&quot;.
      </p>
    </div>
  );
}

/**
 * Every schedule of the owner, each with a link to its Chat.
 *
 * @summary the owner's schedules in all Chats
 */
export function SchedulesSection() {
  const { data, isError, refetch } = useSchedulesQuery();

  // A failed refetch keeps the list on screen; only a first load can fail here.
  if (data !== undefined) {
    if (data.items.length === 0) return <EmptySchedules />;

    return (
      <Card>
        <CardContent>
          <ScheduleList
            schedules={data.items}
            renderSource={(schedule) => <SourceChat schedule={schedule} />}
          />
        </CardContent>
      </Card>
    );
  }

  if (isError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load your schedules.</AlertTitle>
        <AlertAction>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    );
  }

  return <SchedulesSectionLoading />;
}

/** The section's placeholder while its data loads, on the server or here. */
export function SchedulesSectionLoading() {
  return <Skeleton className="h-44" />;
}

"use client";

import { type ReactNode, useId, useSyncExternalStore } from "react";

import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { ScrollRegion } from "@workspace/ui/components/custom/scroll-region";
import {
  LOCAL_ZONE,
  Timestamp,
} from "@workspace/ui/components/custom/timestamp";

import type { ScheduleResponse } from "@/lib/api/generated/models";
import type { ScheduleAction } from "@/lib/services/schedules/queries";

/** Why a due schedule started no Run, and what helps. */
const PROBLEMS = {
  no_mode: "This schedule cannot start until you send a message in its Chat.",
  no_model: "This schedule cannot start because its Chat has no usable model.",
};

const FAILED_ACTIONS: Record<ScheduleAction, string> = {
  pause: "Could not pause this schedule.",
  resume: "Could not resume this schedule.",
  delete: "Could not delete this schedule.",
};

const CLOCK_STEP_MS = 5000;

function subscribeToClock(onChange: () => void) {
  const timer = setInterval(onChange, CLOCK_STEP_MS);

  return () => clearInterval(timer);
}

/** Whether a time is over. False on the server and while hydrating, which have
 *  no clock in common with the browser. */
function useHasPassed(at: string): boolean {
  return useSyncExternalStore(
    subscribeToClock,
    () => Date.parse(at) <= Date.now(),
    () => false,
  );
}

function TimeRule({
  schedule: { at, cron, timeZone },
}: {
  schedule: ScheduleResponse;
}) {
  return (
    <p>
      {cron === null ? (
        <>Once at {at?.replace("T", " ")}</>
      ) : (
        <>
          Cron <code className="font-mono">{cron}</code>
        </>
      )}
      , {timeZone}
    </p>
  );
}

function NextTime({
  schedule: { nextAt, pausedAt, timeZone },
}: {
  schedule: ScheduleResponse;
}) {
  // A paused schedule waits for its owner, so it is not due.
  const passed = pausedAt === null ? "Due since" : "Was due";

  return (
    <p>
      {useHasPassed(nextAt) ? passed : "Next"}{" "}
      <Timestamp at={nextAt} format="absolute" zones={[timeZone, LOCAL_ZONE]} />
    </p>
  );
}

/** The API's sentence for a change that failed, after what failed. */
export type ScheduleFailure = { action: ScheduleAction; message: string };

type ScheduleItemProps = {
  schedule: ScheduleResponse;
  /** Where the schedule belongs, on a page that shows more than one Chat. */
  source?: ReactNode;
  /** A change is on its way, so none other can start. */
  busy: boolean;
  failure?: ScheduleFailure;
  onAction: (action: ScheduleAction) => void;
};

function Actions({ schedule, busy, onAction }: ScheduleItemProps) {
  const toggle = schedule.pausedAt === null ? "pause" : "resume";
  const label = toggle === "pause" ? "Pause" : "Resume";

  return (
    <div className="flex gap-2">
      <Button
        variant="outline"
        size="xs"
        aria-label={`${label} ${schedule.title}`}
        disabled={busy}
        onClick={() => onAction(toggle)}
      >
        {label}
      </Button>
      <Button
        variant="outline"
        size="xs"
        aria-label={`Delete ${schedule.title}`}
        disabled={busy}
        onClick={() => onAction("delete")}
      >
        Delete
      </Button>
    </div>
  );
}

/**
 * One schedule: its title and state, when it runs, why it cannot start, its
 * instruction, and the actions of the owner. The model wrote the title and the
 * instruction, so both render as plain text.
 *
 * @summary a schedule with its times, instruction, and actions
 */
export function ScheduleItem(props: ScheduleItemProps) {
  const { schedule, source, failure } = props;
  const { title, prompt, pausedAt, problem } = schedule;
  const titleId = useId();

  return (
    <li aria-labelledby={titleId} className="flex flex-col gap-2 px-3 py-3">
      <div className="flex items-start justify-between gap-2">
        <p id={titleId} className="min-w-0 text-sm font-medium wrap-anywhere">
          {title}
        </p>
        {pausedAt !== null && <Badge variant="outline">Paused</Badge>}
      </div>
      <div className="flex flex-col gap-0.5 text-xs wrap-anywhere text-muted-foreground">
        {source !== undefined && <p>{source}</p>}
        <TimeRule schedule={schedule} />
        <NextTime schedule={schedule} />
      </div>
      {problem !== null && (
        <p className="text-xs text-destructive">{PROBLEMS[problem]}</p>
      )}
      <ScrollRegion label={`Instruction of ${title}`} className="max-h-24">
        <p className="text-xs wrap-anywhere whitespace-pre-wrap">{prompt}</p>
      </ScrollRegion>
      <Actions {...props} />
      {failure !== undefined && (
        <p role="alert" className="text-xs text-destructive">
          {FAILED_ACTIONS[failure.action]} {failure.message}
        </p>
      )}
    </li>
  );
}

import { CalendarClockIcon } from "lucide-react";

import {
  LOCAL_ZONE,
  Timestamp,
} from "@workspace/ui/components/custom/timestamp";
import {
  Marker,
  MarkerContent,
  MarkerIcon,
} from "@workspace/ui/components/marker";

import type { SchedulePayload } from "@/lib/services/chat/schedule-notice";

/**
 * The start of a turn that a schedule started: its title, and the time it was
 * planned for in its own zone, which can be earlier than the turn.
 *
 * @summary a notice for a turn that a schedule started
 */
export function ScheduleNoticePart({
  payload: { title, plannedAt, timeZone },
}: {
  payload: SchedulePayload;
}) {
  return (
    <Marker variant="border" className="my-1">
      <MarkerIcon>
        <CalendarClockIcon aria-hidden="true" />
      </MarkerIcon>
      <MarkerContent>
        Schedule: {title}, planned for{" "}
        <Timestamp
          at={plannedAt}
          format="absolute"
          zones={[timeZone, LOCAL_ZONE]}
        />
      </MarkerContent>
    </Marker>
  );
}

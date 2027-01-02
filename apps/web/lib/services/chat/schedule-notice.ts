import { z } from "zod";

import { contextItemEnvelope } from "./context-item-envelope";

const schedulePayloadSchema = z.object({
  title: z.string().refine((value) => value.trim().length > 0),
  plannedAt: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
  timeZone: z.string(),
});

/** What the transcript renders of a due schedule. The model wrote the title:
 *  render it as plain text only. */
export type SchedulePayload = z.infer<typeof schedulePayloadSchema>;

/** The API-authored item of a turn that a schedule started. */
export type ScheduleNoticePart = {
  type: "data-context";
  data: {
    v: 1;
    producer: "schedule";
    form: "notice";
    runId: string;
    payload: SchedulePayload;
    text?: string;
  };
};

/** Validate only rendered fields; other payload fields stay unread. */
export function isScheduleNoticePart(
  value: unknown,
): value is ScheduleNoticePart {
  const envelope = contextItemEnvelope(value, "schedule");

  return (
    envelope !== undefined &&
    schedulePayloadSchema.safeParse(envelope.payload).success
  );
}

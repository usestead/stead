"use client";

import { type ReactNode, useState } from "react";

import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import type { ScheduleResponse } from "@/lib/api/generated/models";
import { useScheduleChanges } from "@/lib/services/schedules/queries";

import { ScheduleItem } from "./schedule-item";

function DeleteScheduleDialog({
  schedule,
  pending,
  onClose,
  onConfirm,
}: {
  schedule: ScheduleResponse | null;
  pending: boolean;
  onClose: () => void;
  onConfirm: (id: string) => void;
}) {
  return (
    <ConfirmDeleteDialog
      open={schedule !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Delete this schedule?"
      description={
        schedule &&
        `${schedule.title} starts no Run after this. A Run that it already started continues.`
      }
      isPending={pending}
      onConfirm={() => schedule && onConfirm(schedule.id)}
    />
  );
}

/**
 * Schedules with their actions: the one list that Session details and Settings
 * share. A delete asks first, because nothing brings a schedule back.
 *
 * @summary the owner's schedules, each with pause, resume, and delete
 */
export function ScheduleList<Row extends ScheduleResponse>({
  schedules,
  renderSource,
}: {
  schedules: ReadonlyArray<Row>;
  renderSource?: (schedule: Row) => ReactNode;
}) {
  const { change, pending, failure } = useScheduleChanges();
  const [deleting, setDeleting] = useState<Row | null>(null);
  const close = () => setDeleting(null);

  return (
    <>
      <ul aria-label="Schedules" className="divide-y">
        {schedules.map((schedule) => (
          <ScheduleItem
            key={schedule.id}
            schedule={schedule}
            source={renderSource?.(schedule)}
            busy={pending}
            failure={failure?.id === schedule.id ? failure : undefined}
            onAction={(action) =>
              action === "delete"
                ? setDeleting(schedule)
                : change({ id: schedule.id, action })
            }
          />
        ))}
      </ul>
      <DeleteScheduleDialog
        schedule={deleting}
        pending={pending}
        onClose={close}
        // A failure shows on the entry, under the dialog.
        onConfirm={(id) =>
          change({ id, action: "delete" }, { onSettled: close })
        }
      />
    </>
  );
}

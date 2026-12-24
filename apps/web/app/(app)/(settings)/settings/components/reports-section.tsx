"use client";

import { useState } from "react";
import Link from "next/link";
import { Trash2Icon } from "lucide-react";

import { Button } from "@workspace/ui/components/button";
import { toast } from "@workspace/ui/components/sonner";

import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { ReportList } from "@/components/reports/report-list";
import type { ReportResponse, ReportType } from "@/lib/api/generated/models";
import {
  useDeleteReport,
  useReportsQuery,
} from "@/lib/services/reports/queries";

/** Opens the Chat at the turn that produced the report, when it still exists. */
function SourceChat({ report }: { report: ReportResponse }) {
  return (
    <Link
      href={
        report.messageSequence === null
          ? `/chat/${report.chatId}`
          : `/chat/${report.chatId}#msg-${report.messageSequence}`
      }
      className="underline underline-offset-4 hover:text-foreground"
    >
      {report.chatTitle ?? "Untitled Chat"}
    </Link>
  );
}

function DeleteReport({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" size="xs" onClick={onClick}>
      <Trash2Icon aria-hidden="true" />
      Delete report
    </Button>
  );
}

/**
 * The owner's own reports: what the assistant observed about Stead in their
 * Chats, each with a link to its turn and a delete action.
 *
 * @summary the owner's list of assistant reports
 */
export function ReportsSection() {
  const [type, setType] = useState<ReportType | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const query = useReportsQuery(type);
  const remove = useDeleteReport();

  return (
    <>
      <ReportList
        query={query}
        type={type}
        onTypeChange={setType}
        empty="When the assistant notices a problem with Stead, such as a tool that refuses valid input, it records it here."
        renderSource={(report) => <SourceChat report={report} />}
        renderAction={(report) => (
          <DeleteReport onClick={() => setDeleting(report.id)} />
        )}
      />
      <ConfirmDeleteDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this report?"
        description="The report is removed for you and for administrators. The Chat is not changed."
        isPending={remove.isPending}
        onConfirm={() => {
          if (deleting === null) return;

          remove.mutate(deleting, {
            onError: () => toast.error("The report could not be deleted."),
            onSettled: () => setDeleting(null),
          });
        }}
      />
    </>
  );
}

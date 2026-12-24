"use client";

import { type ReactNode, useState } from "react";

import { SectionPage } from "@/app/shell/section-rail";
import { ReportDetail } from "@/components/reports/report-item";
import { ReportList } from "@/components/reports/report-list";
import type {
  AdministrationReportResponse,
  ReportOwnerResponse,
  ReportType,
} from "@/lib/api/generated/models";
import { useAdministrationReportsQuery } from "@/lib/services/reports/queries";

/** An account can have an empty name. */
const ownerLabel = ({ id, name, email }: ReportOwnerResponse) =>
  name || email || id;

/** Who the report came from, and the ids of its source. They are text: an
 *  administrator cannot open another owner's Chat. */
function SourceDetails({ report }: { report: AdministrationReportResponse }) {
  const { owner } = report;

  return (
    <>
      <ReportDetail label="Owner">
        {owner.name && owner.email
          ? `${owner.name} (${owner.email})`
          : ownerLabel(owner)}
      </ReportDetail>
      <ReportDetail label="Chat ID">
        <code className="font-mono">{report.chatId}</code>
      </ReportDetail>
      <ReportDetail label="Run ID">
        <code className="font-mono">{report.runId}</code>
      </ReportDetail>
    </>
  );
}

/** The page's title and explanation, which its loading state shows too. */
export function ReportsFrame({ children }: { children: ReactNode }) {
  return (
    <SectionPage
      title="Reports"
      description="Problems with Stead that the assistant noticed in the Chats of all users. It can be mistaken. Only the owner of a report can delete it."
    >
      {children}
    </SectionPage>
  );
}

/** The reports of all owners, read-only. */
export default function AdminReportsPage() {
  const [type, setType] = useState<ReportType | null>(null);
  const query = useAdministrationReportsQuery(type);

  return (
    <ReportsFrame>
      <ReportList
        query={query}
        type={type}
        onTypeChange={setType}
        empty="When the assistant notices a problem with Stead in any user's Chat, it records it here."
        renderSource={({ owner }) => ownerLabel(owner)}
        renderDetails={(report) => <SourceDetails report={report} />}
      />
    </ReportsFrame>
  );
}

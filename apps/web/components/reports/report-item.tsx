"use client";

import { type ReactNode, useState } from "react";
import {
  BotIcon,
  ChevronDownIcon,
  FlagIcon,
  LayersIcon,
  type LucideIcon,
  ShieldAlertIcon,
  SlidersHorizontalIcon,
  WrenchIcon,
} from "lucide-react";

import { Button } from "@workspace/ui/components/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible";
import {
  LOCAL_ZONE,
  Timestamp,
} from "@workspace/ui/components/custom/timestamp";
import { cn } from "@workspace/ui/lib/utils";

import { RelativeTime } from "@/components/relative-time";
import type { ReportResponse, ReportType } from "@/lib/api/generated/models";
import {
  modelDisplayName,
  useModelsQuery,
} from "@/lib/services/models/queries";
import { REPORT_TYPE_LABELS } from "@/lib/services/reports/labels";

const TYPE_ICONS: Record<ReportType, LucideIcon> = {
  tool: WrenchIcon,
  configuration: SlidersHorizontalIcon,
  model: BotIcon,
  context: LayersIcon,
  prompt_injection: ShieldAlertIcon,
  other: FlagIcon,
};

/** What every list of reports shows, whoever may read it. */
export type ReportRow = Pick<
  ReportResponse,
  "id" | "type" | "description" | "modelId" | "steadVersion" | "createdAt"
>;

/** One labelled fact in a report's details. */
export function ReportDetail({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="gap-4 sm:flex">
      <dt className="shrink-0 text-muted-foreground sm:w-28">{label}</dt>
      <dd className="wrap-anywhere">{children}</dd>
    </div>
  );
}

function ReportDetails({
  report,
  details,
  action,
}: {
  report: ReportRow;
  details?: ReactNode;
  action?: ReactNode;
}) {
  const { data } = useModelsQuery();

  return (
    <CollapsibleContent>
      <div className="space-y-3 pt-2 text-xs">
        <dl className="space-y-1.5">
          {details}
          <ReportDetail label="Recorded">
            <Timestamp
              at={report.createdAt}
              format="absolute"
              zones={[LOCAL_ZONE, "UTC"]}
            />
          </ReportDetail>
          <ReportDetail label="Model">
            {modelDisplayName(report.modelId, data?.models)}
          </ReportDetail>
          <ReportDetail label="Stead version">
            {report.steadVersion}
          </ReportDetail>
        </dl>
        {action}
      </div>
    </CollapsibleContent>
  );
}

function DetailsTrigger() {
  return (
    <CollapsibleTrigger
      render={<Button variant="ghost" size="icon-xs" />}
      className="group/details"
    >
      <ChevronDownIcon
        aria-hidden="true"
        className="text-muted-foreground transition-transform group-data-[panel-open]/details:rotate-180"
      />
      <span className="sr-only">Details</span>
    </CollapsibleTrigger>
  );
}

function TypeIcon({ type }: { type: ReportType }) {
  const Icon = TYPE_ICONS[type];

  return (
    <span className="hidden size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground sm:flex">
      <Icon aria-hidden="true" className="size-4" />
    </span>
  );
}

type ReportItemProps = {
  report: ReportRow;
  source: ReactNode;
  details?: ReactNode;
  action?: ReactNode;
};

/**
 * One report: the observation first, what it is about and where it came from
 * under it, and the rest on demand. The description is the assistant's own
 * text, which a web page may have influenced, so it renders as plain text: no
 * Markdown, no links.
 */
export function ReportItem({ report, source, ...rest }: ReportItemProps) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      render={<li className="flex gap-3 py-4 first:pt-0 last:pb-0" />}
    >
      <TypeIcon type={report.type} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start gap-3">
          <p
            className={cn(
              "min-w-0 flex-1 text-sm wrap-anywhere",
              // Closed, the lines run together, so a blank one costs nothing.
              open ? "whitespace-pre-wrap" : "line-clamp-3",
            )}
          >
            {report.description}
          </p>
          <DetailsTrigger />
        </div>
        <p className="text-xs wrap-anywhere text-muted-foreground">
          {REPORT_TYPE_LABELS[report.type]}
          {" · "}
          {source}
          {" · "}
          <RelativeTime date={report.createdAt} />
        </p>
        <ReportDetails report={report} {...rest} />
      </div>
    </Collapsible>
  );
}

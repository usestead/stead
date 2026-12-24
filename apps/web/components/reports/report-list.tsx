"use client";

import type { ReactNode } from "react";
import { FlagIcon } from "lucide-react";

import { Alert, AlertAction, AlertTitle } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@workspace/ui/components/toggle-group";

import { ReportType, type ReportTypeCount } from "@/lib/api/generated/models";
import { REPORT_TYPE_LABELS } from "@/lib/services/reports/labels";

import { ReportItem, type ReportRow } from "./report-item";

const ALL_TYPES = "all";

/** The part of an infinite query the list reads. */
type ReportsQuery<Row> = {
  data?: {
    pages: ReadonlyArray<{
      items: ReadonlyArray<Row>;
      counts: ReadonlyArray<ReportTypeCount>;
    }>;
  };
  isPending: boolean;
  /** The rows of the previous filter, while the next one loads. */
  isPlaceholderData: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  refetch: () => void;
  fetchNextPage: () => void;
};

type ReportListProps<Row> = {
  query: ReportsQuery<Row>;
  type: ReportType | null;
  onTypeChange: (type: ReportType | null) => void;
  /** Explains the page when no report exists at all. */
  empty: string;
  /** Where the report came from, on the line every row shows. */
  renderSource: (report: Row) => ReactNode;
  /** More facts for the row's details, as `ReportDetail`s. */
  renderDetails?: (report: Row) => ReactNode;
  renderAction?: (report: Row) => ReactNode;
};

/** How many reports the filter covers; `null` is every type. */
const total = (
  counts: ReadonlyArray<ReportTypeCount>,
  type: ReportType | null,
) =>
  counts.reduce(
    (sum, entry) =>
      type === null || entry.type === type ? sum + entry.count : sum,
    0,
  );

/** All types, then each type that has reports or is the filter. */
function filterOptions(
  type: ReportType | null,
  counts: ReadonlyArray<ReportTypeCount>,
) {
  return [
    { value: ALL_TYPES, label: "All", count: total(counts, null) },
    ...Object.values(ReportType).flatMap((value) => {
      const count = counts.find((entry) => entry.type === value)?.count ?? 0;

      return count > 0 || value === type
        ? [{ value, label: REPORT_TYPE_LABELS[value], count }]
        : [];
    }),
  ];
}

/** The types that have reports, each with how many. One type is no choice, so
 *  the filter then shows only while it is set. */
function TypeFilter({
  type,
  counts,
  onTypeChange,
}: {
  type: ReportType | null;
  counts: ReadonlyArray<ReportTypeCount>;
  onTypeChange: (type: ReportType | null) => void;
}) {
  if (counts.length < 2 && type === null) return null;

  return (
    <ToggleGroup
      aria-label="Report type"
      size="sm"
      spacing={1}
      className="max-w-full flex-wrap"
      value={[type ?? ALL_TYPES]}
      onValueChange={([next]) =>
        onTypeChange(
          Object.values(ReportType).find((value) => value === next) ?? null,
        )
      }
    >
      {filterOptions(type, counts).map(({ value, label, count }) => (
        <ToggleGroupItem key={value} value={value}>
          {label}
          <span className="text-muted-foreground tabular-nums group-aria-pressed/toggle:text-foreground">
            {count}
          </span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function LoadError({
  children,
  onRetry,
}: {
  children: string;
  onRetry: () => void;
}) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{children}</AlertTitle>
      <AlertAction>
        <Button variant="outline" size="sm" onClick={() => onRetry()}>
          Try again
        </Button>
      </AlertAction>
    </Alert>
  );
}

export function ReportListSkeleton() {
  return (
    <Card>
      <CardContent>
        <div className="divide-y">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex gap-3 py-4 first:pt-0 last:pb-0">
              <Skeleton className="hidden size-8 shrink-0 sm:block" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/5" />
                <Skeleton className="h-3 w-48" />
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function EmptyReports({ children }: { children: string }) {
  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center">
      <FlagIcon
        aria-hidden="true"
        className="mb-1 size-8 text-muted-foreground"
      />
      <p className="text-sm font-medium">No reports yet</p>
      <p className="max-w-sm text-sm text-balance text-muted-foreground">
        {children}
      </p>
    </div>
  );
}

/** How much of the list is loaded, and the way to the rest. */
function MoreReports<Row>({
  query,
  shown,
  of,
}: {
  query: ReportsQuery<Row>;
  shown: number;
  of: number;
}) {
  if (query.isFetchNextPageError && !query.isFetchingNextPage)
    return (
      <LoadError onRetry={query.fetchNextPage}>
        Could not load more reports.
      </LoadError>
    );

  // While a filter loads, the rows and pages are still the previous one's.
  if (!query.hasNextPage || query.isPlaceholderData) return null;

  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground tabular-nums">
        Showing {shown} of {of}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={query.isFetchingNextPage}
        onClick={() => query.fetchNextPage()}
      >
        {query.isFetchingNextPage ? "Loading…" : "Load more"}
      </Button>
    </div>
  );
}

function ReportRows<Row extends ReportRow>({
  items,
  busy,
  renderSource,
  renderDetails,
  renderAction,
}: Pick<
  ReportListProps<Row>,
  "renderSource" | "renderDetails" | "renderAction"
> & {
  items: ReadonlyArray<Row>;
  busy: boolean;
}) {
  return (
    <Card>
      <CardContent>
        <ul aria-label="Reports" aria-busy={busy} className="divide-y">
          {items.map((report) => (
            <ReportItem
              key={report.id}
              report={report}
              source={renderSource(report)}
              details={renderDetails?.(report)}
              action={renderAction?.(report)}
            />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * Reports, newest first, with a type filter: the one list that Settings and
 * Administration share. The caller supplies what differs: the source, more
 * details, and the action.
 *
 * @summary a filterable list of assistant reports
 */
export function ReportList<Row extends ReportRow>({
  query,
  type,
  onTypeChange,
  empty,
  ...rows
}: ReportListProps<Row>) {
  if (query.data === undefined)
    return query.isPending ? (
      <ReportListSkeleton />
    ) : (
      <LoadError onRetry={query.refetch}>Could not load reports.</LoadError>
    );

  const items = query.data.pages.flatMap((page) => page.items);
  const counts = query.data.pages.at(-1)?.counts ?? [];

  // The previous filter had no rows, so there is nothing to keep meanwhile.
  if (query.isPlaceholderData && items.length === 0)
    return <ReportListSkeleton />;

  if (type === null && items.length === 0)
    return <EmptyReports>{empty}</EmptyReports>;

  return (
    <div className="space-y-4">
      <TypeFilter type={type} counts={counts} onTypeChange={onTypeChange} />
      {items.length === 0 && type !== null ? (
        <p className="text-sm text-muted-foreground">
          No reports of type {REPORT_TYPE_LABELS[type]}.
        </p>
      ) : (
        <ReportRows items={items} busy={query.isPlaceholderData} {...rows} />
      )}
      <MoreReports
        query={query}
        shown={items.length}
        of={total(counts, type)}
      />
    </div>
  );
}

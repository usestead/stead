import { fn } from "storybook/test";

import type {
  ReportPageResponse,
  ReportType,
} from "../../../api/generated/models";

/**
 * Storybook manual mock for the reports queries (registered in preview.tsx).
 * The query-key factory is re-declared, since `sb.mock` redirects `../queries`
 * to this module.
 */
export const reportQueryKeys = {
  all: ["reports"] as const,
  mine: (type: ReportType | null) =>
    [...reportQueryKeys.all, "mine", type] as const,
};

export const refetchReports = fn().mockName("refetchReports");

export const fetchNextReports = fn().mockName("fetchNextReports");

export const useReportsQuery = fn(
  (_type: ReportType | null) =>
    ({ data: undefined, isPending: true, isError: false }) satisfies {
      data: { pages: Array<ReportPageResponse> } | undefined;
      isPending: boolean;
      isError: boolean;
    },
).mockName("useReportsQuery");

export const deleteReportMutate = fn().mockName("deleteReportMutate");

export const useDeleteReport = fn(() => ({
  isPending: false,
  mutate: deleteReportMutate,
})).mockName("useDeleteReport");

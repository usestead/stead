import {
  type InfiniteData,
  type QueryKey,
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import type {
  AdministrationReportPageResponse,
  ReportPageResponse,
  ReportType,
} from "../../api/generated/models";
import {
  deleteReport,
  listAdministrationReports,
  listReports,
} from "../../api/generated/reports/reports";
import { getApiErrorStatus } from "../../api/errors";
import { createAuthenticatedBrowserFetch } from "../../api/fetch";

export const reportQueryKeys = {
  all: ["reports"] as const,
  /** The owner's reports; `null` is every type. */
  mine: (type: ReportType | null) =>
    [...reportQueryKeys.all, "mine", type] as const,
  administration: (type: ReportType | null) =>
    [...reportQueryKeys.all, "administration", type] as const,
};

/** The owner's reports, newest first, one cursor page at a time. */
export function useReportsQuery(type: ReportType | null) {
  return useInfiniteQuery<
    ReportPageResponse,
    Error,
    InfiniteData<ReportPageResponse, string | undefined>,
    QueryKey,
    string | undefined
  >({
    queryKey: reportQueryKeys.mine(type),
    queryFn: ({ pageParam, signal }) =>
      listReports(
        { type: type ?? undefined, before: pageParam },
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    // A filter change keeps the old rows until the new ones arrive.
    placeholderData: keepPreviousData,
  });
}

/** The reports of all owners, for Administration. */
export function useAdministrationReportsQuery(type: ReportType | null) {
  return useInfiniteQuery<
    AdministrationReportPageResponse,
    Error,
    InfiniteData<AdministrationReportPageResponse, string | undefined>,
    QueryKey,
    string | undefined
  >({
    queryKey: reportQueryKeys.administration(type),
    queryFn: ({ pageParam, signal }) =>
      listAdministrationReports(
        { type: type ?? undefined, before: pageParam },
        { signal },
        createAuthenticatedBrowserFetch(globalThis.fetch),
      ),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

export function useDeleteReport() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      try {
        await deleteReport(
          id,
          undefined,
          createAuthenticatedBrowserFetch(globalThis.fetch),
        );
      } catch (error) {
        // Already deleted, in another tab or with its Chat.
        if (getApiErrorStatus(error) !== 404) throw error;
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: reportQueryKeys.all }),
  });
}

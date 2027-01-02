"use client";

import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleStopIcon,
  CircleXIcon,
  HourglassIcon,
  LoaderCircleIcon,
} from "lucide-react";
import Link from "next/link";

import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@workspace/ui/components/sidebar";
import { Skeleton } from "@workspace/ui/components/skeleton";

import { SidebarRowTitle } from "@/components/sidebar-row-title";
import type { SubagentResponse } from "@/lib/api/generated/models";
import {
  subagentState,
  useSubagents,
  type SubagentState,
} from "@/lib/services/subagents/queries";

import { JobsLoadError } from "./job-display";
import type { SectionView } from "./section-list";

const STATE_LABELS: Record<SubagentState, string> = {
  running: "Running",
  waiting: "Waiting",
  completed: "Completed",
  stopped: "Stopped",
  failed: "Failed",
};

const isAtWork = (subagent: SubagentResponse): boolean =>
  ["running", "waiting"].includes(subagentState(subagent));

function subagentsSummary(subagents: ReadonlyArray<SubagentResponse>): string {
  const live = subagents.filter(isAtWork).length;

  if (live > 0) return `${String(live)} at work`;

  return subagents.length === 0
    ? "No subagents"
    : `${String(subagents.length)} finished`;
}

export function useSubagentsSection(
  chatId: string,
  enabled: boolean,
): SectionView {
  const query = useSubagents(chatId, enabled);
  const subagents = query.data?.items ?? [];

  return {
    title: "Subagents",
    summary: subagentsSummary(subagents),
    content: (
      <SubagentsSectionView
        subagents={subagents}
        loading={query.isPending}
        error={query.error?.message}
        onRetry={() => void query.refetch()}
      />
    ),
  };
}

/** The subagents of the Chat, newest first; each row opens one. */
export function SubagentsSectionView({
  subagents,
  loading = false,
  error,
  onRetry,
}: {
  subagents: ReadonlyArray<SubagentResponse>;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
}) {
  if (loading) return <SubagentsLoading />;

  if (error)
    return (
      <JobsLoadError
        error={error}
        onRetry={onRetry}
        label="Subagents could not be loaded"
      />
    );

  return (
    <div className="pb-1">
      <SidebarMenu>
        {subagents.length === 0 ? (
          <NoSubagents />
        ) : (
          subagents.map((subagent) => (
            <SubagentRow key={subagent.chatId} subagent={subagent} />
          ))
        )}
      </SidebarMenu>
    </div>
  );
}

function NoSubagents() {
  return (
    <SidebarMenuItem>
      <span className="flex h-8 min-w-0 items-center gap-2 px-2 text-sm text-muted-foreground [&>svg]:size-4 [&>svg]:shrink-0">
        <CircleDashedIcon aria-hidden="true" />
        <span className="truncate">No subagents yet</span>
      </span>
    </SidebarMenuItem>
  );
}

function SubagentsLoading() {
  return (
    <output
      className="flex flex-col gap-2 px-2 pb-2"
      aria-label="Loading subagents"
    >
      <Skeleton className="h-7 w-full" />
    </output>
  );
}

function SubagentStateIcon({ state }: { state: SubagentState }) {
  switch (state) {
    case "running":
      return (
        <LoaderCircleIcon
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
        />
      );
    case "waiting":
      return <HourglassIcon aria-hidden="true" />;
    case "completed":
      return <CircleCheckIcon aria-hidden="true" />;
    case "stopped":
      return <CircleStopIcon aria-hidden="true" />;
    case "failed":
      return <CircleXIcon aria-hidden="true" />;
  }
}

function SubagentRow({ subagent }: { subagent: SubagentResponse }) {
  const state = subagentState(subagent);

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={<Link href={`/chat/${subagent.chatId}`} prefetch={false} />}
      >
        <SubagentStateIcon state={state} />
        <span className="min-w-0 flex-1">
          <SidebarRowTitle
            text={subagent.title ?? "New chat"}
            shimmer={state === "running"}
          />
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {STATE_LABELS[state]}
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

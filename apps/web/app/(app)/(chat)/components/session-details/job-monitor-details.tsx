import { useOptionalActiveRuns } from "@/contexts/active-runs-context";
import {
  useChatMonitors,
  useStopChatMonitor,
} from "@/lib/services/jobs/queries";
import { SidebarMenuItem } from "@workspace/ui/components/sidebar";
import { Button } from "@workspace/ui/components/button";
import type { ChatMonitorResponse } from "@/lib/api/generated/models";
import {
  parsePullRequestUrl,
  pullRequestReference,
} from "@/lib/services/chat-links/pull-request-url";
import { JobsLoadError } from "./job-display";

export type MonitorControls = {
  items: ReadonlyArray<ChatMonitorResponse>;
  stop: (id: string) => void;
  stopping?: string;
  failed?: string;
  inspectionError?: string;
  retryInspection?: () => void;
};

const LABEL = {
  starting: "Starting monitor",
  active: "Monitoring",
  stale: "Monitor disconnected",
  settled: "Job settled",
  stopped: "Monitor stopped",
  expired: "Monitor expired",
  denied: "Monitor stopped: source access denied",
} satisfies Record<ChatMonitorResponse["state"], string>;

const DELAY = {
  batch_window: "Collecting changes",
  run_active: "Waiting for a Run boundary",
  awaiting_jobs: "Run is waiting for jobs",
  awaiting_quota: "Run is waiting for quota",
  wake_limit: "Waiting for the Chat wake limit",
  run_unavailable: "No eligible Run",
} satisfies Record<NonNullable<ChatMonitorResponse["delayReason"]>, string>;

/** A pull request monitor has no job to settle: a merge or close settles it. */
function monitorLabel({ state, sourceKind }: ChatMonitorResponse): string {
  return state === "settled" && sourceKind === "github_pull_request"
    ? "Pull request merged or closed"
    : LABEL[state];
}

/** Whether the API can still stop the monitor. */
function isStoppable({ state }: ChatMonitorResponse): boolean {
  return (
    state === "starting" ||
    state === "active" ||
    state === "stale" ||
    state === "settled"
  );
}

function MonitorTime({ label, value }: { label: string; value: string }) {
  return (
    <span>
      {label} <time dateTime={value}>{new Date(value).toLocaleString()}</time>
    </span>
  );
}

export function JobMonitorDetails({
  monitor,
  controls,
}: {
  monitor?: ChatMonitorResponse;
  controls?: MonitorControls;
}) {
  if (!monitor) return null;

  const { id, state, source } = monitor;

  return (
    <div className="flex flex-col gap-1 px-2.5 py-2 text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-2">
        <span>{monitorLabel(monitor)}</span>
        {isStoppable(monitor) && controls ? (
          <Button
            variant="outline"
            size="xs"
            disabled={controls.stopping === id}
            onClick={() => controls.stop(id)}
            aria-label={`Stop monitor for ${source ?? id}`}
          >
            Stop monitor
          </Button>
        ) : null}
      </div>
      <code className="break-all">{id}</code>
      {state === "denied" ? null : (
        <MonitorFacts monitor={monitor} failed={controls?.failed === id} />
      )}
    </div>
  );
}

/** A pull request by GitHub's short reference, as a link; a job by its locator. */
function MonitorSource({ source }: { source: string }) {
  const pullRequest = parsePullRequestUrl(source);

  if (pullRequest === undefined) return <code>{source}</code>;

  const reference = pullRequestReference(pullRequest);

  return (
    <a
      href={pullRequest.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Pull request ${reference}, opens in a new tab`}
      className="break-all underline underline-offset-2 hover:text-foreground"
    >
      {reference}
    </a>
  );
}

function MonitorFacts({
  monitor,
  failed,
}: {
  monitor: ChatMonitorResponse;
  failed: boolean;
}) {
  const {
    source,
    expiresAt,
    observedAt,
    delayReason,
    stdoutTruncated,
    stderrTruncated,
  } = monitor;

  return (
    <>
      {source ? <MonitorSource source={source} /> : null}
      {expiresAt ? <MonitorTime label="Expires" value={expiresAt} /> : null}
      {observedAt ? (
        <MonitorTime label="Last observed" value={observedAt} />
      ) : (
        <span>No successful observation yet</span>
      )}
      {delayReason ? <span>{DELAY[delayReason]}</span> : null}
      {stdoutTruncated ? <span>stdout capture limit reached</span> : null}
      {stderrTruncated ? <span>stderr capture limit reached</span> : null}
      {failed ? <span role="alert">Could not stop monitor</span> : null}
    </>
  );
}

/**
 * The monitors no job row shows: a live one without a job, such as a pull
 * request's, and a denied one, of which only the id and state remain. The API
 * keeps listing ended monitors, so an ended one without a job has no row.
 */
export function joblessMonitors(items: MonitorControls["items"]) {
  return items.filter(
    (monitor) =>
      monitor.state === "denied" ||
      (monitor.jobId === undefined && isStoppable(monitor)),
  );
}

export function JoblessMonitors({ controls }: { controls?: MonitorControls }) {
  return joblessMonitors(controls?.items ?? []).map((monitor) => (
    <SidebarMenuItem key={monitor.id}>
      <JobMonitorDetails monitor={monitor} controls={controls} />
    </SidebarMenuItem>
  ));
}

export function MonitorInspectionError({
  controls,
}: {
  controls?: MonitorControls;
}) {
  if (!controls?.inspectionError) return null;

  return (
    <JobsLoadError
      error={controls.inspectionError}
      onRetry={controls.retryInspection}
      label="Monitors could not be loaded"
    />
  );
}

export function useMonitorControls(
  chatId: string,
  enabled: boolean,
): MonitorControls {
  const hasLiveRun =
    useOptionalActiveRuns()?.activeChatIds.has(chatId) ?? false;

  const monitors = useChatMonitors(chatId, enabled, hasLiveRun);
  const stopMonitor = useStopChatMonitor();

  const stopId =
    stopMonitor.variables?.chatId === chatId
      ? stopMonitor.variables.id
      : undefined;

  return {
    items: monitors.data?.items ?? [],
    inspectionError: monitors.error?.message,
    retryInspection: () => void monitors.refetch(),
    stop: (id) => stopMonitor.mutate({ chatId, id }),
    stopping: stopMonitor.isPending ? stopId : undefined,
    failed: stopMonitor.isError ? stopId : undefined,
  };
}

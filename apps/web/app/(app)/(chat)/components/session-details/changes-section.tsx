"use client";

import { useId } from "react";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@workspace/ui/components/button";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@workspace/ui/components/sidebar";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Spinner } from "@workspace/ui/components/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@workspace/ui/components/tooltip";
import { cn } from "@workspace/ui/lib/utils";

import { HoverReveal } from "@/components/hover-reveal";
import { SidebarRowTitle } from "@/components/sidebar-row-title";
import type {
  ChatLinkCiResponse,
  ChatLinkResponse,
  ChatLinkStatusResponse,
} from "@/lib/api/generated/models";
import {
  chatLinkFailureMessage,
  useAddChatLink,
  useChatLinks,
  useRemoveChatLink,
} from "@/lib/services/chat-links/queries";
import {
  changeReference,
  parseChangeUrl,
} from "@/lib/services/chat-links/change-url";

import { JobsLoadError } from "./job-display";
import { LinkChangeItem } from "./link-change";
import type { SectionView } from "./section-list";

/** The number of links, by the word of their forge when they share one. */
function changesSummary(links: ReadonlyArray<ChatLinkResponse>): string {
  if (links.length === 0) return "None linked";

  const [kind, ...others] = new Set(links.map(({ url }) => changeKind(url)));
  const noun = others.length === 0 ? kind : "change";

  return `${String(links.length)} ${noun}${links.length === 1 ? "" : "s"}`;
}

function changeKind(url: string) {
  return parseChangeUrl(url)?.kind ?? "pull request";
}

/** The Changes section: the Chat's linked pull requests and merge requests. */
export function useChangesSection(
  chatId: string,
  enabled: boolean,
): SectionView {
  const links = useChatLinks(chatId, enabled);
  const add = useAddChatLink();
  const remove = useRemoveChatLink();
  const items = links.data?.items ?? [];
  // The mutations outlive a Chat switch: show their state only in their Chat.
  const addHere = add.variables?.chatId === chatId;
  const removeHere = remove.variables?.chatId === chatId;

  return {
    title: "Changes",
    summary: changesSummary(items),
    content: (
      <ChangesSectionView
        key={chatId}
        links={items}
        loading={links.isPending && enabled}
        error={links.error?.message}
        onRetry={() => void links.refetch()}
        adding={addHere && add.isPending}
        addError={
          addHere && add.error ? chatLinkFailureMessage(add.error) : undefined
        }
        onAdd={(url, onAdded) =>
          add.mutate({ chatId, url }, { onSuccess: onAdded })
        }
        removingId={
          removeHere && remove.isPending ? remove.variables.linkId : undefined
        }
        removeError={
          removeHere && remove.error
            ? chatLinkFailureMessage(remove.error)
            : undefined
        }
        onRemove={(linkId) => remove.mutate({ chatId, linkId })}
      />
    ),
  };
}

export interface ChangesSectionViewProps {
  links: ReadonlyArray<ChatLinkResponse>;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  adding?: boolean;
  /** The server's sentence for the last failed add. */
  addError?: string;
  /** Adds a URL; `onAdded` closes the field once it is linked. */
  onAdd: (url: string, onAdded: () => void) => void;
  removingId?: string;
  /** The server's sentence for the last failed remove. */
  removeError?: string;
  onRemove: (linkId: string) => void;
}

/** The linked changes, each with its unlink control, then the row that links another. */
export function ChangesSectionView({
  links,
  loading = false,
  error,
  onRetry,
  ...controls
}: ChangesSectionViewProps) {
  if (loading) return <ChangesLoading />;

  if (error) {
    return (
      <JobsLoadError
        error={error}
        onRetry={onRetry}
        label="Linked changes could not be loaded"
      />
    );
  }

  return <LinkList links={links} {...controls} />;
}

function LinkList({
  links,
  ...controls
}: Omit<ChangesSectionViewProps, "loading" | "error" | "onRetry">) {
  return (
    <div className="flex flex-col gap-1 pb-1">
      <SidebarMenu aria-label="Linked changes">
        {links.map((link) => (
          <LinkRow
            key={link.id}
            link={link}
            removing={controls.removingId === link.id}
            onRemove={controls.onRemove}
          />
        ))}
        <LinkChangeItem
          adding={controls.adding ?? false}
          addError={controls.addError}
          onAdd={controls.onAdd}
        />
      </SidebarMenu>
      {controls.removeError && (
        <p role="alert" className="px-2 text-xs text-destructive">
          {controls.removeError}
        </p>
      )}
    </div>
  );
}

/** Two rows in the shape of a link row: the state icon and two lines. */
function ChangesLoading() {
  return (
    <output
      className="flex flex-col gap-1 pb-1"
      aria-label="Loading linked changes"
    >
      <SkeletonRow wide />
      <SkeletonRow />
    </output>
  );
}

function SkeletonRow({ wide = false }: { wide?: boolean }) {
  return (
    <span className="flex gap-2 p-2">
      <Skeleton className="mt-0.5 size-4" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex h-5 items-center">
          <Skeleton className={cn("h-3.5", wide ? "w-4/5" : "w-3/5")} />
        </span>
        <span className="flex h-4 items-center">
          <Skeleton className="h-3 w-1/3" />
        </span>
      </span>
    </span>
  );
}

/**
 * One linked change, in the chat list's row shape: the whole row opens its
 * page on the forge, and Unlink appears in flow on hover or keyboard focus.
 */
function LinkRow({
  link,
  removing,
  onRemove,
}: {
  link: ChatLinkResponse;
  removing: boolean;
  onRemove: (linkId: string) => void;
}) {
  return (
    <SidebarMenuItem>
      {/* ChatItemRow's surface: the fill and the focus ring belong to the
          row, so the chromeless link and the unlink control share them. */}
      <div className="flex items-center rounded-md pr-1 hover:bg-sidebar-accent has-[a:focus-visible]:inset-ring-2 has-[a:focus-visible]:inset-ring-sidebar-ring">
        <LinkRowAnchor link={link} />
        <UnlinkButton link={link} removing={removing} onRemove={onRemove} />
      </div>
    </SidebarMenuItem>
  );
}

const PULL_REQUEST_STATES = {
  open: { StateIcon: GitPullRequestIcon, label: "Open" },
  draft: { StateIcon: GitPullRequestDraftIcon, label: "Draft" },
  merged: { StateIcon: GitMergeIcon, label: "Merged" },
  closed: { StateIcon: GitPullRequestClosedIcon, label: "Closed" },
};

function pullRequestState({
  state,
  isDraft,
}: ChatLinkStatusResponse): keyof typeof PULL_REQUEST_STATES {
  if (state === "MERGED") return "merged";

  if (state === "CLOSED") return "closed";

  return isDraft ? "draft" : "open";
}

/** The forge's full reference, from the URL the API stored. */
function linkReference(link: ChatLinkResponse): string {
  const change = parseChangeUrl(link.url);

  return change ? changeReference(change) : shortReference(link);
}

/** `#7` for a pull request, `!7` for a merge request. */
function shortReference({ url, number }: ChatLinkResponse): string {
  return parseChangeUrl(url)?.shortReference ?? `#${String(number)}`;
}

/** The row's name: the state and the title, or the reference without status. */
function linkName(link: ChatLinkResponse): string {
  const { status } = link;
  const kind = changeKind(link.url);

  const subject =
    status === null
      ? `${kind === "merge request" ? "Merge request" : "Pull request"} ${linkReference(link)}`
      : `${PULL_REQUEST_STATES[pullRequestState(status)].label} ${kind} ${shortReference(link)}: ${status.title}`;

  return `${subject}, opens in a new tab`;
}

/**
 * The link the row is. It carries its name itself: the state word that the
 * icon shows, then the title; the line below describes it.
 */
function LinkRowAnchor({ link }: { link: ChatLinkResponse }) {
  const detailsId = useId();

  return (
    <SidebarMenuButton
      variant="chromeless"
      className="h-auto min-w-0 flex-1"
      render={
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={linkName(link)}
          aria-describedby={link.status === null ? undefined : detailsId}
          title={link.status === null ? link.url : undefined}
        />
      }
    >
      {link.status === null ? (
        <UnreadLinkText link={link} />
      ) : (
        <StatusLinkText
          reference={shortReference(link)}
          status={link.status}
          detailsId={detailsId}
        />
      )}
    </SidebarMenuButton>
  );
}

/** On the title's line: a 16px icon centered in its 20px line height. */
const STATE_ICON_CLASS = "mt-0.5 self-start text-muted-foreground";

/**
 * The state's icon, the title, and under it the number, the line counts, and
 * the CI rollup. The title is author-controlled, so it renders as a text node.
 */
function StatusLinkText({
  reference,
  status,
  detailsId,
}: {
  reference: string;
  status: ChatLinkStatusResponse;
  detailsId: string;
}) {
  const state = pullRequestState(status);
  const { StateIcon } = PULL_REQUEST_STATES[state];

  return (
    <>
      <StateIcon aria-hidden="true" className={STATE_ICON_CLASS} />
      <span className="flex min-w-0 flex-1 flex-col">
        <SidebarRowTitle
          text={status.title}
          // A closed pull request reads as an archived Chat does.
          className={cn(state === "closed" && "text-muted-foreground")}
        />
        <span
          id={detailsId}
          className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
        >
          <span className="shrink-0">{reference}</span>
          <span aria-hidden="true">·</span>
          <LineCounts
            additions={status.additions}
            deletions={status.deletions}
          />
          {status.ci && <CiMark ci={status.ci} />}
        </span>
      </span>
    </>
  );
}

/**
 * The added and deleted lines, exact. On a row too narrow for them, such as
 * a running or failing one while its Unlink shows, they are what yields; the
 * native title keeps them whole.
 */
function LineCounts({
  additions,
  deletions,
}: Pick<ChatLinkStatusResponse, "additions" | "deletions">) {
  const counts = `+${additions.toLocaleString("en-US")} −${deletions.toLocaleString("en-US")}`;

  return (
    <span title={counts} className="min-w-0 truncate">
      {counts}
    </span>
  );
}

function ciPresentation({ state, passed, total }: ChatLinkCiResponse) {
  const counts = `${String(passed)} of ${String(total)}`;

  if (state === "SUCCESS") {
    return {
      MarkIcon: CircleCheckIcon,
      label: `CI passed ${counts}`,
      failing: false,
    };
  }

  if (state === "FAILURE" || state === "ERROR") {
    return {
      MarkIcon: CircleXIcon,
      label: `CI failing, ${counts} passed`,
      failing: true,
    };
  }

  return {
    MarkIcon: CircleDashedIcon,
    label: `CI running, ${counts} passed`,
    failing: false,
  };
}

/**
 * The CI rollup at the end of line two: a mark, and passed of total while CI
 * runs or fails. A passed rollup is its mark alone, as in GitHub's pull
 * request list, so the line counts keep their room. No tooltip trigger can
 * live inside the link, so the native title shows the sentence that screen
 * readers get.
 */
function CiMark({ ci }: { ci: ChatLinkCiResponse }) {
  const { MarkIcon, label, failing } = ciPresentation(ci);

  return (
    <span title={label} className="ml-auto flex shrink-0 items-center gap-1">
      {/* `!`: the menu button sizes every descendant svg to 16px. Only the
          mark of a failure is red; its count stays muted. */}
      <MarkIcon
        aria-hidden="true"
        className={cn("size-3.5!", failing && "text-destructive")}
      />
      {ci.state !== "SUCCESS" && (
        <span aria-hidden="true">
          {ci.passed}/{ci.total}
        </span>
      )}
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * A link without status: the forge's short reference stands in for the title,
 * and the URL, of which a row shows only the start, sits below it. A long
 * repository name fades; the number after it stays whole, as a badge does.
 */
function UnreadLinkText({ link }: { link: ChatLinkResponse }) {
  const change = parseChangeUrl(link.url);

  return (
    <>
      <GitPullRequestIcon aria-hidden="true" className={STATE_ICON_CLASS} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0">
          {change && <SidebarRowTitle text={change.repository} />}
          <span className="shrink-0">{shortReference(link)}</span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {link.url.replace(/^https:\/\//u, "")}
        </span>
      </span>
    </>
  );
}

function UnlinkButton({
  link,
  removing,
  onRemove,
}: {
  link: ChatLinkResponse;
  removing: boolean;
  onRemove: (linkId: string) => void;
}) {
  return (
    // While the remove is in flight the control stays out, with a spinner in
    // place of its icon; the row keeps its contrast.
    <HoverReveal atRest={removing}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              // Inside the reveal's track, so the gap collapses with it.
              className="ml-1"
              aria-label={`Unlink ${shortReference(link)}`}
              disabled={removing}
              onClick={() => onRemove(link.id)}
            />
          }
        >
          {removing ? (
            <Spinner aria-hidden="true" className="size-3" />
          ) : (
            <XIcon aria-hidden="true" />
          )}
        </TooltipTrigger>
        <TooltipContent>Unlink</TooltipContent>
      </Tooltip>
    </HoverReveal>
  );
}

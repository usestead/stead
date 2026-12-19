"use client";

import { useState, type FormEvent } from "react";
import {
  CircleDashedIcon,
  GitPullRequestIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@workspace/ui/components/button";
import { SidebarInput } from "@workspace/ui/components/sidebar";
import { Skeleton } from "@workspace/ui/components/skeleton";

import type { ChatLinkResponse } from "@/lib/api/generated/models";
import {
  chatLinkFailureMessage,
  useAddChatLink,
  useChatLinks,
  useRemoveChatLink,
} from "@/lib/services/chat-links/queries";

import { JobsLoadError } from "./job-display";
import type { SectionView } from "./section-list";

function changesSummary(count: number): string {
  if (count === 0) return "No pull requests";

  return count === 1 ? "1 pull request" : `${String(count)} pull requests`;
}

/** The Changes section: the Chat's linked pull requests. */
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
    summary: changesSummary(items.length),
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
  /** Adds a pull request URL; `onAdded` clears the field once it is linked. */
  onAdd: (url: string, onAdded: () => void) => void;
  removingId?: string;
  /** The server's sentence for the last failed remove. */
  removeError?: string;
  onRemove: (linkId: string) => void;
}

/** The linked pull requests, each with its remove control, and the add form. */
export function ChangesSectionView({
  links,
  loading = false,
  error,
  onRetry,
  ...controls
}: ChangesSectionViewProps) {
  if (loading) {
    return (
      <output
        className="flex flex-col gap-2 px-2 pb-2"
        aria-label="Loading pull requests"
      >
        <Skeleton className="h-7 w-full" />
      </output>
    );
  }

  if (error) {
    return (
      <JobsLoadError
        error={error}
        onRetry={onRetry}
        label="Pull requests could not be loaded"
      />
    );
  }

  return (
    <div className="flex flex-col gap-1 pb-2">
      <LinkList links={links} {...controls} />
      <AddLinkForm
        adding={controls.adding ?? false}
        addError={controls.addError}
        onAdd={controls.onAdd}
      />
    </div>
  );
}

/** A failed change, in the server's own sentence. */
function ChangeError({ message }: { message?: string }) {
  if (!message) return null;

  return (
    <p role="alert" className="px-2 text-xs text-destructive">
      {message}
    </p>
  );
}

function LinkList({
  links,
  removingId,
  removeError,
  onRemove,
}: Pick<
  ChangesSectionViewProps,
  "links" | "removingId" | "removeError" | "onRemove"
>) {
  return (
    <>
      <ul aria-label="Linked pull requests" className="flex flex-col">
        {links.length === 0 ? (
          // A muted fact row, the shape the other sections give an absence.
          <li className="flex h-8 min-w-0 items-center gap-2 px-2 text-sm text-muted-foreground [&>svg]:size-4 [&>svg]:shrink-0">
            <CircleDashedIcon aria-hidden="true" />
            <span className="truncate">No linked pull requests</span>
          </li>
        ) : (
          links.map((link) => (
            <LinkRow
              key={link.id}
              link={link}
              removing={removingId === link.id}
              onRemove={onRemove}
            />
          ))
        )}
      </ul>
      <ChangeError message={removeError} />
    </>
  );
}

/** The CI rollup as passed of total checks, or nothing while none ran. */
function ciLabel(ci: NonNullable<ChatLinkResponse["status"]>["ci"]) {
  return ci === null ? null : `CI ${String(ci.passed)}/${String(ci.total)}`;
}

/**
 * One linked pull request. The title is author-controlled, so it renders as
 * a text node; a link without status shows its URL and number.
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
  const title = link.status?.title ?? link.url;

  return (
    <li className="flex flex-col">
      <div className="flex h-8 min-w-0 items-center gap-2 pr-1 pl-2 text-sm">
        <GitPullRequestIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          title={title}
          className="min-w-0 flex-1 truncate hover:underline"
        >
          {title}
        </a>
        <Button
          aria-label={`Remove #${String(link.number)}`}
          variant="ghost"
          size="icon-xs"
          disabled={removing}
          onClick={() => onRemove(link.id)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      <LinkMeta link={link} />
    </li>
  );
}

/** The number, and with status the line counts and the CI rollup. */
function LinkMeta({ link }: { link: ChatLinkResponse }) {
  const { status } = link;

  return (
    <div className="flex gap-2 pr-2 pl-8 font-mono text-xs">
      <span className="text-muted-foreground">#{link.number}</span>
      {status && (
        <>
          <span>+{status.additions.toLocaleString("en-US")}</span>
          <span className="text-destructive">
            −{status.deletions.toLocaleString("en-US")}
          </span>
          <span className="ml-auto text-muted-foreground">
            {ciLabel(status.ci)}
          </span>
        </>
      )}
    </div>
  );
}

function AddLinkForm({
  adding,
  addError,
  onAdd,
}: {
  adding: boolean;
  addError?: string;
  onAdd: ChangesSectionViewProps["onAdd"];
}) {
  const [url, setUrl] = useState("");

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmed = url.trim();

    if (trimmed !== "") onAdd(trimmed, () => setUrl(""));
  };

  return (
    <>
      <form onSubmit={submit} className="flex items-center gap-1 px-2">
        <SidebarInput
          type="url"
          aria-label="Pull request URL"
          placeholder="Pull request URL"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          disabled={adding}
        />
        <Button
          type="submit"
          aria-label="Link pull request"
          variant="ghost"
          size="icon-sm"
          disabled={adding || url.trim() === ""}
        >
          <PlusIcon aria-hidden="true" />
        </Button>
      </form>
      <ChangeError message={addError} />
    </>
  );
}

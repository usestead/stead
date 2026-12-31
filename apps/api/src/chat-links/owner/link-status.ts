import type { ChatLink } from '../../db/schema';
import {
  readPullRequestStatuses,
  type PullRequestStatus,
  type PullRequestStatusDeps,
} from '../../github/pull-request-status';
import { parseMergeRequestLink } from '../../gitlab/merge-request-link';
import { readMergeRequestStatuses } from '../../gitlab/merge-request-status';
import {
  DEFAULT_PERMISSION_MODE,
  admitDerivedCall,
} from '../../tools/permissions';
import type { ToolContext } from '../../tools/types';
import type { WebFetchFailure } from '../../web/web-adapters';

/** How long one API process serves a Chat's last status result. */
export const STATUS_WINDOW_MS = 60_000;

type Forge = 'GitHub' | 'GitLab';

type StatusLink = Pick<ChatLink, 'id' | 'url' | 'linkKey'>;

/** The statuses of one list, by link id. A link without one has no entry. */
export type LinkStatuses = ReadonlyMap<string, PullRequestStatus>;

export type LinkStatusDeps = Omit<
  PullRequestStatusDeps,
  'token' | 'onFailure'
> & {
  readonly githubToken: string | undefined;
  /** The enabled `gitlab` web adapter's entry. Turning that adapter off also
   *  stops the status of merge requests; its token is optional. */
  readonly gitlab: { readonly token?: string } | undefined;
  /** Hears a failed request and how many admitted links it covered. */
  readonly onFailure: (
    failure: WebFetchFailure,
    links: number,
    forge: Forge,
  ) => void;
  /** Whether the operator offers `read` (the `artifactReadable` rule). */
  readonly readOffered: boolean;
};

/**
 * The operator's line for a status read that returned nothing: how many
 * links it covered, the failure class, and the HTTP status. The failure's
 * message, the response body, and any refused URL stay out, since they can
 * carry upstream text.
 */
export function statusFailureLog(
  failure: WebFetchFailure,
  links: number,
  forge: Forge,
): string {
  const status =
    failure.httpStatus === undefined ? '' : ` ${String(failure.httpStatus)}`;

  return `Chat link status read failed for ${String(links)} ${forge} link(s): ${failure.type}${status}.`;
}

/** `read` admits the URL in `default` mode, whatever any Run of the Chat uses. */
function admits(
  context: ToolContext,
  url: string,
  rejectTexts: ReadonlyArray<string> = [],
): boolean {
  return (
    admitDerivedCall(
      { ...context, permissionMode: DEFAULT_PERMISSION_MODE },
      { tool: 'read', args: { path: url }, rejectTexts },
    )?.decision === 'allow'
  );
}

/** One forge's statuses, in the order of its URLs. */
type StatusRead = (
  urls: ReadonlyArray<string>,
) => Promise<ReadonlyArray<PullRequestStatus | undefined>>;

/** How each forge reads its statuses, or nothing when it may send no request. */
function statusReads(
  deps: LinkStatusDeps,
): Readonly<Record<Forge, StatusRead | undefined>> {
  const { githubToken, gitlab } = deps;

  return {
    GitHub:
      githubToken === undefined
        ? undefined
        : (urls) =>
            readPullRequestStatuses(urls, {
              ...deps,
              token: githubToken,
              onFailure: (failure) =>
                deps.onFailure(failure, urls.length, 'GitHub'),
            }),
    GitLab:
      gitlab === undefined
        ? undefined
        : (urls) =>
            readMergeRequestStatuses(urls, {
              ...deps,
              token: gitlab.token,
              onFailure: (failure, links) =>
                deps.onFailure(failure, links, 'GitLab'),
            }),
  };
}

/**
 * The status of each link `read` admits, before the request for the stored
 * URL and its link key, and after it for the URL the forge returns
 * (chat-links design D5). No `read` or no admitted link sends nothing, and one
 * forge's failure keeps the other's statuses.
 */
export async function readLinkStatuses(
  context: ToolContext,
  links: ReadonlyArray<StatusLink>,
  deps: LinkStatusDeps,
): Promise<LinkStatuses> {
  if (!deps.readOffered) return new Map();

  const admitted: Record<Forge, Array<StatusLink>> = { GitHub: [], GitLab: [] };

  for (const link of links) {
    if (!admits(context, link.url, [link.linkKey])) continue;

    admitted[
      parseMergeRequestLink(link.url) === undefined ? 'GitHub' : 'GitLab'
    ].push(link);
  }

  const reads = statusReads(deps);

  const found = await Promise.all(
    (['GitHub', 'GitLab'] as const).map(async (forge) => {
      const forgeLinks = admitted[forge];

      if (forgeLinks.length === 0) return [];

      const statuses = await reads[forge]?.(
        forgeLinks.map(({ url }) => url),
      ).catch(() => undefined);

      return forgeLinks.flatMap((link, index) => {
        const status = statuses?.[index];

        return status !== undefined && admits(context, status.url)
          ? [[link.id, status] as const]
          : [];
      });
    }),
  );

  return new Map(found.flat());
}

type WindowEntry = {
  readonly expiresAt: number;
  /** The links the result was read for; a different set is a miss. */
  readonly linkIds: string;
  readonly result: Promise<LinkStatuses>;
};

/**
 * One status request per Chat per window in this process. The entry holds
 * the request's promise, so concurrent lists share it and a failure is kept
 * like a result. Callers look it up only after the owner's rows load under
 * RLS, so an entry never serves another owner. A link set that differs from
 * the entry's is a miss, so any add or remove ends the window, also one by
 * `link` or `unlink` in another process.
 */
export class LinkStatusWindow {
  private readonly entries = new Map<string, WindowEntry>();

  constructor(private readonly now: () => number = Date.now) {}

  statuses(
    chatId: string,
    links: ReadonlyArray<StatusLink>,
    read: () => Promise<LinkStatuses>,
  ): Promise<LinkStatuses> {
    const now = this.now();
    const linkIds = links.map(({ id }) => id).join(',');
    const entry = this.entries.get(chatId);

    if (
      entry !== undefined &&
      entry.expiresAt > now &&
      entry.linkIds === linkIds
    )
      return entry.result;

    for (const [id, { expiresAt }] of this.entries)
      if (expiresAt <= now) this.entries.delete(id);

    const result = read().catch((): LinkStatuses => new Map());

    this.entries.set(chatId, {
      expiresAt: now + STATUS_WINDOW_MS,
      linkIds,
      result,
    });

    return result;
  }

  /** How many Chats hold an entry; for tests of expired-entry removal. */
  get size(): number {
    return this.entries.size;
  }
}

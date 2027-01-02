/** A change a Chat can link, named by a URL that the owner typed or pasted. */
export interface ChangeUrl {
  /** The form the API stores. */
  url: string;
  kind: "pull request" | "merge request";
  /** `owner/repo` on GitHub, the full group path on GitLab. */
  repository: string;
  number: number;
  /** The change's number as its forge writes it: `#7` or `!7`. */
  shortReference: string;
}

// The API's patterns (apps/api/src/github/api/url.ts and
// apps/api/src/gitlab/api/url.ts), so nothing parses here that the server then
// refuses, except a GitLab group with a reserved name.
const PULL_PATH =
  /^\/([A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})$/u;

const MERGE_REQUEST_PATH =
  /^\/([A-Za-z0-9_.][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_.][A-Za-z0-9_.-]*){1,20})(?:\/-)?\/merge_requests\/([1-9][0-9]{0,9})$/u;

/** The largest GraphQL `Int`, the API's limit on a linked change. */
const MAX_NUMBER = 2_147_483_647;

/**
 * The change a URL names. Unlike the API, it also accepts `http://` and no
 * scheme, and it drops a query and a fragment, so a URL copied from the
 * address bar or a comment link works as it is.
 */
export function parseChangeUrl(text: string): ChangeUrl | undefined {
  const trimmed = text.trim();

  const candidate = /^https?:\/\//iu.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  if (!URL.canParse(candidate)) return undefined;

  const source = new URL(candidate);

  if (source.port !== "" || source.username !== "" || source.password !== "") {
    return undefined;
  }

  const gitlab = source.hostname === "gitlab.com";

  if (!gitlab && source.hostname !== "github.com") return undefined;

  const match = (gitlab ? MERGE_REQUEST_PATH : PULL_PATH).exec(source.pathname);

  if (match === null || Number(match[2]) > MAX_NUMBER) return undefined;

  const [, repository, digits] = match;

  return gitlab
    ? {
        url: `https://gitlab.com/${repository}/-/merge_requests/${digits}`,
        kind: "merge request",
        repository,
        number: Number(digits),
        shortReference: `!${digits}`,
      }
    : {
        url: `https://github.com/${repository}/pull/${digits}`,
        kind: "pull request",
        repository,
        number: Number(digits),
        shortReference: `#${digits}`,
      };
}

/** The forge's own reference: `owner/repo#7` or `group/project!7`. */
export function changeReference({
  repository,
  shortReference,
}: ChangeUrl): string {
  return `${repository}${shortReference}`;
}

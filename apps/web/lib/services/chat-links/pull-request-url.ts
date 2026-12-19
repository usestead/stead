/** A GitHub pull request named by a URL that the owner typed or pasted. */
export interface PullRequestUrl {
  /** `https://github.com/<owner>/<repo>/pull/<number>`, the form the API accepts. */
  url: string;
  owner: string;
  repo: string;
  number: number;
}

// The API's patterns (apps/api/src/github/api/url.ts), so nothing parses here
// that the server then refuses.
const PULL_PATH =
  /^\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9][0-9]{0,9})$/u;

/** The largest GraphQL `Int`, the API's limit on a linked pull request. */
const MAX_PULL_REQUEST_NUMBER = 2_147_483_647;

/**
 * The pull request a URL names. Unlike the API, it also accepts `http://` and
 * no scheme, and it drops a query and a fragment, so a URL copied from the
 * address bar or a comment link works as it is.
 */
export function parsePullRequestUrl(text: string): PullRequestUrl | undefined {
  const trimmed = text.trim();

  const candidate = /^https?:\/\//iu.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  if (!URL.canParse(candidate)) return undefined;

  const source = new URL(candidate);

  if (
    source.hostname !== "github.com" ||
    source.port !== "" ||
    source.username !== "" ||
    source.password !== ""
  ) {
    return undefined;
  }

  const match = PULL_PATH.exec(source.pathname);

  if (match === null) return undefined;

  const [, owner, repo, digits] = match;
  const number = Number(digits);

  if (number > MAX_PULL_REQUEST_NUMBER) return undefined;

  return {
    url: `https://github.com/${owner}/${repo}/pull/${digits}`,
    owner,
    repo,
    number,
  };
}

/** GitHub's own short reference to a pull request: `owner/repo#number`. */
export function pullRequestReference({
  owner,
  repo,
  number,
}: PullRequestUrl): string {
  return `${owner}/${repo}#${String(number)}`;
}

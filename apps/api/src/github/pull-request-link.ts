import { parseGithubUrl } from './api/url';

/** The largest GraphQL `Int`, so one stored link cannot fail a batched read. */
const MAX_PULL_REQUEST_NUMBER = 2_147_483_647;

export type PullRequestLink = {
  /** The pull request URL without query or fragment, in the given spelling. */
  readonly url: string;
  /** The URL with lowercase owner and repository (chat-links design D1). */
  readonly linkKey: string;
};

/**
 * The Chat link a text names: only `https://github.com/<owner>/<repo>/pull/<n>`
 * (chat-links design D2). The parser reads the path only, so a query and a
 * fragment are dropped.
 */
export function parsePullRequestLink(
  text: string,
): PullRequestLink | undefined {
  const source = URL.parse(text);
  const target = source === null ? undefined : parseGithubUrl(source);

  if (target?.kind !== 'pull' || target.number > MAX_PULL_REQUEST_NUMBER)
    return undefined;

  const url = `https://github.com/${target.owner}/${target.repo}/pull/${target.number}`;

  return {
    url,
    linkKey: `https://github.com/${target.owner.toLowerCase()}/${target.repo.toLowerCase()}/pull/${target.number}`,
  };
}

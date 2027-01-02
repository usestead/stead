import { GITLAB_ORIGIN } from './api/client';
import { parseGitlabUrl } from './api/url';

/** The largest GraphQL `Int`, the limit of a linked pull request too. */
const MAX_MERGE_REQUEST_NUMBER = 2_147_483_647;

export type MergeRequestLink = {
  /** The merge request URL with `/-/` and without query or fragment. */
  readonly url: string;
  /** The URL with a lowercase project path, which GitLab reads as the same. */
  readonly linkKey: string;
  readonly project: string;
  readonly number: number;
};

/** The Chat link a text names: one gitlab.com merge request. */
export function parseMergeRequestLink(
  text: string,
): MergeRequestLink | undefined {
  const source = URL.parse(text);
  const target = source === null ? undefined : parseGitlabUrl(source);

  if (
    target?.kind !== 'merge-request' ||
    target.number > MAX_MERGE_REQUEST_NUMBER
  ) {
    return undefined;
  }

  const { project, number } = target;

  const urlOf = (path: string) =>
    `${GITLAB_ORIGIN}/${path}/-/merge_requests/${number}`;

  return {
    url: urlOf(project),
    linkKey: urlOf(project.toLowerCase()),
    project,
    number,
  };
}

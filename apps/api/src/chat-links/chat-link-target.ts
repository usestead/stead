import { parsePullRequestLink } from '../github/pull-request-link';
import { parseMergeRequestLink } from '../gitlab/merge-request-link';
import type { ChatLinkTarget } from './chat-link-store';

/** The link a text names: one GitHub pull request or GitLab merge request. */
export function parseChatLinkTarget(text: string): ChatLinkTarget | undefined {
  const target = parsePullRequestLink(text) ?? parseMergeRequestLink(text);

  return target && { url: target.url, linkKey: target.linkKey };
}

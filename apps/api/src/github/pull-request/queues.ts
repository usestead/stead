import {
  githubPullRequestPollsChannel,
  type GithubPullRequestPoll,
} from '../../queue/generated/queue-protocol';
import { defineQueue } from '../../queue/queue';

/** One poll chain per credential: a stately queue keyed by the credential. */
export const GITHUB_POLL_QUEUE = defineQueue<GithubPullRequestPoll>({
  name: githubPullRequestPollsChannel.address,
  options: githubPullRequestPollsChannel.options,
  parse: (data) => githubPullRequestPollsChannel.payload.parse(data),
});

import {
  githubPullRequestMonitorsChannel,
  githubPullRequestPollsChannel,
  type GithubPullRequestMonitorJob,
  type GithubPullRequestPoll,
} from '../../queue/generated/queue-protocol';
import { defineQueue } from '../../queue/queue';

/** One poll chain per credential: a stately queue keyed by the credential. */
export const GITHUB_POLL_QUEUE = defineQueue<GithubPullRequestPoll>({
  name: githubPullRequestPollsChannel.address,
  options: githubPullRequestPollsChannel.options,
  parse: (data) => githubPullRequestPollsChannel.payload.parse(data),
});

/** Due observations and deliveries of single pull request monitors. */
export const GITHUB_MONITOR_QUEUE = defineQueue<GithubPullRequestMonitorJob>({
  name: githubPullRequestMonitorsChannel.address,
  options: githubPullRequestMonitorsChannel.options,
  parse: (data) => githubPullRequestMonitorsChannel.payload.parse(data),
});

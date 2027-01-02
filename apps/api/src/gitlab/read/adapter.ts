import type { GitlabWebAdapterConfig } from '../../instance-config/stead-config';
import type { WebAdapter, WebAdapterOutcome } from '../../web/web-adapter-kit';
import { createGitlabClient } from '../api/client';
import { parseGitlabUrl, type GitlabTarget } from '../api/url';
import { readBlob, readCommit, readProject, readTree } from './code';
import { readJob } from './job';
import { readRelease } from './release';
import { GitlabReadSession } from './session';
import { readIssue, readMergeRequest } from './thread';

/** Creates the native GitLab adapter for gitlab.com. */
export function createGitlabAdapter(
  config: GitlabWebAdapterConfig,
): WebAdapter {
  return {
    id: config.id,
    route: 'native',
    match: (source) => parseGitlabUrl(source) !== undefined,
    lineAddressed: (source) => parseGitlabUrl(source)?.kind === 'blob',
    // GitLab writes `#L10-20` and also reads `#L10-L20`.
    lineAnchor: /^L\d+(?:-L?\d+)?$/u,
    read: (source, io) =>
      readTarget(
        parseGitlabUrl(source)!,
        source,
        new GitlabReadSession(
          createGitlabClient({ fetch: io.fetch, token: config.token }),
        ),
      ),
  };
}

function readTarget(
  target: GitlabTarget,
  source: URL,
  session: GitlabReadSession,
): Promise<WebAdapterOutcome> {
  switch (target.kind) {
    case 'issue':
      return readIssue(target, session);
    case 'merge-request':
      return readMergeRequest(target, session);
    case 'project':
      return readProject(target, source, session);
    case 'tree':
      return readTree(target, source, session);
    case 'blob':
      return readBlob(target, session);
    case 'commit':
      return readCommit(target, session);
    case 'job':
      return readJob(target, session);
    default:
      return readRelease(target, session);
  }
}

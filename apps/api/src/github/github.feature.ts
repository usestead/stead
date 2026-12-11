import {
  contribute,
  defineFeature,
  MONITOR_SOURCE_POINT,
  WEB_ADAPTER_POINT,
} from '../sdk';
import { GithubPullRequestSource } from './pull-request/source';
import { SOURCE_KIND } from './pull-request/store';
import { createGithubAdapter } from './read/adapter';

/**
 * GitHub: the `github` web adapter `read` fetches github.com URLs through, and
 * the pull request source `monitor` watches them with. Without this feature
 * `read` fetches those URLs as plain web pages and `monitor` refuses them.
 */
export const githubFeature = defineFeature({
  id: 'github',
  dependsOn: ['web'],
  contributes: [
    contribute(WEB_ADAPTER_POINT, {
      name: 'github',
      settings: {},
      entry: ({ token }) =>
        token === undefined
          ? { id: 'github', use: 'github' }
          : { id: 'github', use: 'github', token },
      create(config) {
        if (config.use !== 'github') {
          throw new Error(
            `web adapter "github" cannot be built from a "${config.use}" entry`,
          );
        }

        return createGithubAdapter(config);
      },
    }),
    contribute(MONITOR_SOURCE_POINT, {
      kind: SOURCE_KIND,
      provider: GithubPullRequestSource,
    }),
  ],
});

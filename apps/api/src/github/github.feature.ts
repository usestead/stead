import { contribute, defineFeature, WEB_ADAPTER_POINT } from '../sdk';
import { createGithubAdapter } from './read/adapter';

/**
 * GitHub: the `github` web adapter `read` fetches github.com URLs through.
 * Without this feature `read` fetches those URLs as plain web pages.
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
  ],
});

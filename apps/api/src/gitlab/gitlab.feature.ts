import { contribute, defineFeature, WEB_ADAPTER_POINT } from '../sdk';
import { createGitlabAdapter } from './read/adapter';

/** GitLab: the `gitlab` web adapter `read` fetches gitlab.com URLs through. */
export const gitlabFeature = defineFeature({
  id: 'gitlab',
  dependsOn: ['web'],
  contributes: [
    contribute(WEB_ADAPTER_POINT, {
      name: 'gitlab',
      settings: {},
      entry: ({ token }) => ({
        id: 'gitlab',
        use: 'gitlab',
        ...(token !== undefined && { token }),
      }),
      create(config) {
        if (config.use !== 'gitlab') {
          throw new Error(
            `web adapter "gitlab" cannot be built from a "${config.use}" entry`,
          );
        }

        return createGitlabAdapter(config);
      },
    }),
  ],
});

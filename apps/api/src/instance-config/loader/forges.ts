import {
  InstanceConfigError,
  WHOLE_VALUE_TOKEN_PATTERN,
} from '@workspace/config-interpolation';

import type { RawInstanceConfig, SteadConfig } from '../stead-config';
import {
  type LoaderContext,
  resolveInterpolatedWithSubstitutions,
} from './primitives';

/** A forge's token once resolved; without one its requests are anonymous. */
type ForgeToken = SteadConfig['github'];

export type ForgeConfig = Pick<SteadConfig, 'github' | 'gitlab'>;

export function resolveGithubConfig(
  raw: RawInstanceConfig | undefined,
  context: LoaderContext,
): SteadConfig['github'] {
  return resolveToken(raw?.github?.token, 'github.token', context);
}

export function resolveGitlabConfig(
  raw: RawInstanceConfig | undefined,
  context: LoaderContext,
): SteadConfig['gitlab'] {
  const instance = raw?.gitlab?.instances?.['gitlab.com'];

  return {
    instances:
      instance === undefined
        ? {}
        : {
            'gitlab.com': resolveToken(
              instance.token,
              'gitlab.instances["gitlab.com"].token',
              context,
            ),
          },
  };
}

/** Resolves a forge token, a whole-value `{env:}`/`{path:}` token. */
function resolveToken(
  token: string | undefined,
  configPath: string,
  { env, credentials }: LoaderContext,
): ForgeToken {
  if (token === undefined) return {};

  if (!WHOLE_VALUE_TOKEN_PATTERN.test(token)) {
    throw new InstanceConfigError(
      `${configPath}: must be a whole-value {env:}/{path:} token`,
    );
  }

  const result = resolveInterpolatedWithSubstitutions(token, configPath, env);

  const resolved = result.value.trim();

  if (resolved === '') {
    throw new InstanceConfigError(
      `${configPath}: must resolve to a nonblank string`,
    );
  }

  credentials.addSecret(result);

  return { token: resolved };
}

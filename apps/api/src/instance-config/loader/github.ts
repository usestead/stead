import {
  InstanceConfigError,
  WHOLE_VALUE_TOKEN_PATTERN,
} from '@workspace/config-interpolation';

import type { RawInstanceConfig, SteadConfig } from '../stead-config';
import {
  type LoaderContext,
  resolveInterpolatedWithSubstitutions,
} from './primitives';

/** Resolves `github.token`, a whole-value `{env:}`/`{path:}` token. */
export function resolveGithubConfig(
  raw: RawInstanceConfig | undefined,
  { env, credentials }: LoaderContext,
): SteadConfig['github'] {
  const token = raw?.github?.token;

  if (token === undefined) return {};

  if (!WHOLE_VALUE_TOKEN_PATTERN.test(token)) {
    throw new InstanceConfigError(
      'github.token: must be a whole-value {env:}/{path:} token',
    );
  }

  const result = resolveInterpolatedWithSubstitutions(
    token,
    'github.token',
    env,
  );

  const resolved = result.value.trim();

  if (resolved === '') {
    throw new InstanceConfigError(
      'github.token: must resolve to a nonblank string',
    );
  }

  credentials.addSecret(result);

  return { token: resolved };
}

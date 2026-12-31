import type { RawInstanceConfig, SteadConfig } from '../stead-config';
import { type LoaderContext, resolveWholeValueSecret } from './primitives';

/** Resolves `github.token`, a whole-value `{env:}`/`{path:}` token. */
export function resolveGithubConfig(
  raw: RawInstanceConfig | undefined,
  context: LoaderContext,
): SteadConfig['github'] {
  const token = raw?.github?.token;

  return token === undefined
    ? {}
    : { token: resolveWholeValueSecret('github.token', token, context) };
}

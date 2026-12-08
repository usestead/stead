import {
  decodeGrepLiteralSpelling,
  normalizeHostScope,
  parsePathScheme,
  splitGrepScope,
} from '@workspace/native-file-tools';

import {
  authorityOf,
  type LocatorIdentity,
} from '../../../locators/locator-spelling';
import { isFileAlias } from '../../../locators/file-alias';
import { formatMachineLocator } from '../../../locators/machine-locator';
import { projectNativeFilePath } from '../../permissions/locator-projection';
import { hostLiteralStart } from './grep-scope-shape';
import {
  literalTargetPath,
  type LocatorContext,
  resolveMachinePath,
} from '../../../machines/workspace-path';

/** A submitted scope with the identity policy matches it as. */
export interface ProjectedGrepScope {
  readonly submitted: string;
  /** The canonical locator prefix, canonical for its scheme; policy matches this. */
  readonly prefix: string;
  /** The decoded absolute prefix on its Machine, without scheme or name. */
  readonly projectedPath?: string;
}

type ScopeProjectionSource = {
  readonly project: (
    scope: string,
    context: LocatorContext,
  ) => ProjectedGrepScope;
};

/** Project a submitted scope through its source-specific policy projection. */
export function projectGrepScope(
  scope: string,
  context: LocatorContext,
  sourceOf: (scheme: string) => ScopeProjectionSource | undefined,
): ProjectedGrepScope {
  const alias = isFileAlias(scope);
  const scheme = alias ? undefined : parsePathScheme(scope);

  if (scheme === undefined)
    return projectMachineScope(scope, context, false, alias);
  const source = sourceOf(scheme.scheme);

  if (source !== undefined) return source.project(scope, context);

  return {
    submitted: scope,
    prefix: projectNativeFilePath(prefixOf(scope), context).canonical,
  };
}

/** A `kb://` or `skill://` scope's canonical policy prefix. */
export function projectAuthorityScope(
  scope: string,
  identity: LocatorIdentity,
): ProjectedGrepScope {
  const head = scope.slice(0, scope.indexOf('://') + 3);

  const authority =
    identity.parse(scope)?.authority ?? authorityOf(scope.slice(head.length));

  const pathPart = scope.slice(head.length + authority.length);
  const prefix = `${head}${authority}${prefixOf(pathPart)}`;

  return { submitted: scope, prefix: projectNativeFilePath(prefix).canonical };
}

/** Project one host or `machine://` scope to its canonical policy prefix. */
export function projectMachineScope(
  scope: string,
  context: LocatorContext,
  machine: boolean,
  alias: boolean,
): ProjectedGrepScope {
  const cut = splitGrepScope(scope);

  if ('error' in cut) return { submitted: scope, prefix: scope };

  const target = resolveMachinePath(machine ? cut.prefix : scope, context);

  if (target.kind !== 'machine') return { submitted: scope, prefix: scope };

  const normalized = normalizeHostScope(literalTargetPath(target));
  const split = machine ? cut : splitGrepScope(normalized);

  if ('error' in split) return { submitted: scope, prefix: scope };

  const prefixText = machine ? normalized : split.prefix;

  const start =
    alias || machine
      ? 0
      : hostLiteralStart(scope, context.workspaceRoot, target.path);

  const projectedPath =
    alias || machine
      ? prefixText
      : prefixText.slice(0, start) +
        decodeGrepLiteralSpelling(prefixText.slice(start));

  return {
    submitted: scope,
    prefix: formatMachineLocator(target.name, projectedPath) ?? projectedPath,
    projectedPath,
  };
}

function prefixOf(pathText: string): string {
  const split = splitGrepScope(pathText);

  return 'error' in split ? pathText : split.prefix;
}

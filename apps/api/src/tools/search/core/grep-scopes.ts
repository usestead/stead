/**
 * The `grep` scope dispatch: a scheme becomes a walkable engine scope, or the
 * closed result that ends the call. Knowledge and skill scopes are resolved by
 * their own modules. Every path scope is a Machine scope: a bare path, a
 * `file:` alias, and a Workspace-relative path land on the current Machine,
 * and that Machine's daemon walks it exactly as it walks a spelled
 * `machine://` scope (host-as-machine design D8).
 */

import {
  decodeGrepLiteralSpelling,
  normalizeHostScope,
  parsePathScheme,
  spellGrepMachineScopeLocator,
  splitGrepScope,
  type GrepBudget,
  type GrepScope,
} from '@workspace/native-file-tools';
import { type UnknownRecord } from '@workspace/runtime-safety';
import {
  SEARCH_ADAPTER_POINT,
  parseSearchScopeFilter,
  type SearchAdapter,
  type SearchAdapterCall,
  type SearchAdapterMode,
} from './search-adapter';
import { grepScopeStrings } from './grep-scope-input';

import {
  formatMachineLocator,
  MACHINE_LOCATOR_IDENTITY,
} from '../../../locators/machine-locator';
import { MEDIA_LOCATOR_SCHEME } from '../../../media/media-locator';
import { type GrepReadAdmission } from './grep-admission';
import {
  isMachineGrepScope,
  machineScopeOf,
  resolveMachineScope,
  type GrepSearchArguments,
  type MachineGrepScope,
} from './grep-machine';
import { decodeFileAlias, isFileAlias } from '../../../locators/file-alias';
import {
  invalidPathResult,
  unsupportedGlobResult,
  type GrepToolError,
} from './grep-results';
import {
  hostLiteralStart,
  type ResolvedScopes,
  type ScopeOutcome,
} from './grep-scope-shape';
import { type LocatorIdentity } from '../../../locators/locator-spelling';
import { type ToolContext } from '../../types';
import {
  projectGrepScope as projectScope,
  projectMachineScope,
  type ProjectedGrepScope,
} from './grep-scope-projection';
import {
  currentMachine,
  type LocatorContext,
  literalTargetPath,
  locatorContext,
  resolveMachinePath,
  type MachineTarget,
} from '../../../machines/workspace-path';

export { type ProjectedGrepScope } from './grep-scope-projection';

export { grepScopeStrings };

/**
 * Built-in adapter implementations. Their refusal and policy projection are
 * registered beside execution so every scope decision uses the same point.
 */

const LANGUAGE_EXTENSIONS = {
  go: 'go',
  javascript: 'js',
  python: 'py',
  rust: 'rs',
  typescript: 'ts',
} as const;

function isSupportedLanguage(
  language: string,
): language is keyof typeof LANGUAGE_EXTENSIONS {
  return Object.hasOwn(LANGUAGE_EXTENSIONS, language);
}

function appendScopeGlob(scope: string, glob: string): string {
  return `${scope.replace(/\/+$/u, '')}/${glob}`;
}

const PATH_SEARCH_FILTERS = [
  {
    name: 'glob',
    token: 'glob',
    costClass: 'local-walk',
    apply: appendScopeGlob,
  },
  {
    name: 'lang',
    token: 'lang',
    costClass: 'local-walk',
    apply: (scope: string, language: string) => {
      const normalizedLanguage = language.toLowerCase();

      const extension = isSupportedLanguage(normalizedLanguage)
        ? LANGUAGE_EXTENSIONS[normalizedLanguage]
        : undefined;

      return extension === undefined
        ? undefined
        : appendScopeGlob(scope, `**/*.${extension}`);
    },
  },
] as const;

function adaptersForIdentity(
  identity: LocatorIdentity,
  refuse: (scope: string, rest: string) => GrepToolError | undefined,
  resolve: (request: ScopeRequest, rest: string) => Promise<ScopeOutcome>,
  project: (scope: string, context: LocatorContext) => ProjectedGrepScope,
): ReadonlyArray<SearchAdapter> {
  return identity.schemes.map((scheme) => ({
    scheme,
    modes: ['regex', 'literal'],
    filters: PATH_SEARCH_FILTERS,
    source: 'walked',
    refuse,
    project,
    execute: (_mode, call) =>
      resolve(call, parsePathScheme(call.scope)?.rest ?? ''),
  }));
}

export const HOST_PATH_SCHEME = '';

export const WALKED_SEARCH_ADAPTERS: ReadonlyArray<SearchAdapter> = [
  ...adaptersForIdentity(
    MACHINE_LOCATOR_IDENTITY,
    (scope) => {
      const parsed = machineScopeOf(scope, 0);

      return 'status' in parsed ? parsed : undefined;
    },
    (call) => resolveMachineScope(call),
    (scope, context) => projectMachineScope(scope, context, true, false),
  ),
  {
    scheme: HOST_PATH_SCHEME,
    source: 'walked',
    modes: ['regex', 'literal'],
    filters: PATH_SEARCH_FILTERS,
    refuse: (scope) => {
      const split = splitGrepScope(scope);

      return 'error' in split
        ? unsupportedGlobResult(split.operator)
        : undefined;
    },
    project: (scope, context) =>
      projectMachineScope(scope, context, false, false),
    execute: (_mode, call) => resolveHostScope(call),
  },
];

function searchAdapterOf(scheme: string): SearchAdapter | undefined {
  return SEARCH_ADAPTER_POINT.read().find(
    (candidate) => candidate.scheme === scheme,
  );
}

/**
 * The shape checks every scope passes before the runner asks policy: a scheme
 * this process cannot search, a `file:` alias that does not decode, the glob
 * operator the engine refuses, and a selector-shaped colon in a `kb://` or
 * `skill://` scope. Pure and synchronous, so a scope that can never be
 * searched yields its `invalid_path` without a recorded permission decision.
 */
export function refuseUnsearchableGrepScopes(
  args: UnknownRecord,
  context: ToolContext,
  requestedMode?: SearchAdapterMode,
): GrepToolError | undefined {
  const scopes = grepScopeStrings(args, context.workspaceRoot?.current());

  if (scopes === undefined) return undefined;
  const mode = requestedMode ?? (args.literal === true ? 'literal' : 'regex');

  for (const scope of scopes) {
    const refused = refuseUnsearchableScope(
      scope,
      requestedMode === undefined ? undefined : mode,
    );

    if (refused !== undefined) return refused;
  }

  return undefined;
}

/** One scope's text refusal, shared with its resolution. */
function refuseUnsearchableScope(
  scope: string,
  mode: SearchAdapterMode | undefined,
): GrepToolError | undefined {
  if (isFileAlias(scope)) {
    const alias = decodeFileAlias(scope);

    if (!alias.ok) return invalidPathResult(alias.message);
    const split = splitGrepScope(alias.hostPath);

    return 'error' in split ? unsupportedGlobResult(split.operator) : undefined;
  }

  const parsed = parsePathScheme(scope);
  const scheme = parsed?.scheme ?? HOST_PATH_SCHEME;
  const adapter = searchAdapterOf(scheme);

  if (adapter === undefined)
    return parsed === undefined
      ? undefined
      : unsearchableSchemeResult(parsed.scheme);

  if (
    (mode !== undefined && !adapter.modes.includes(mode)) ||
    (mode === undefined && adapter.source !== 'walked')
  )
    return invalidPathResult('This path scheme cannot be searched.');

  const parsedFilter = parseSearchScopeFilter(adapter, scope);

  if ('error' in parsedFilter) return invalidPathResult(parsedFilter.error);

  const filtered = parsePathScheme(parsedFilter.scope);

  return adapter.refuse(parsedFilter.scope, filtered?.rest ?? '');
}

/** The closed result a scheme without a backend on this process returns. */
function unsearchableSchemeResult(scheme: string): GrepToolError {
  switch (scheme) {
    case MEDIA_LOCATOR_SCHEME:
      return invalidPathResult('A media:// locator holds no text to search.');
    case 'http':
    case 'https':
      return invalidPathResult(
        'A web locator is fetched, not searched; read one page instead.',
      );
    default:
      return invalidPathResult('This path scheme cannot be searched.');
  }
}

/** One submitted scope and the call state its resolution may spend. */
type ScopeRequest = SearchAdapterCall;

type ResolveOptions = {
  readonly deadlineAt?: number;
  readonly args: GrepSearchArguments;
  readonly budget: GrepBudget;
};

export async function resolveScopes(
  context: ToolContext,
  submitted: ReadonlyArray<string>,
  admission: GrepReadAdmission,
  options: ResolveOptions,
): Promise<ResolvedScopes | { readonly result: GrepToolError }> {
  const { deadlineAt = Number.POSITIVE_INFINITY, args, budget } = options;

  const scopes: Array<GrepScope> = [];
  const machines: Array<MachineGrepScope> = [];
  let ordinal = 0;
  let scopeFailure: GrepToolError | undefined;

  for (const [index, scope] of submitted.entries()) {
    const outcome = await resolveScope({
      context,
      scope,
      index,
      admission,
      deadlineAt,
      args,
      budget,
    });

    if ('result' in outcome) return outcome;

    scopeFailure ??=
      'scopeFailure' in outcome ? outcome.scopeFailure : undefined;
    ordinal = appendResolvedScope(outcome, scopes, machines, ordinal);
  }

  return scopeFailure === undefined
    ? { scopes, machines }
    : { scopes, machines, scopeFailure };
}

function appendResolvedScope(
  outcome: Exclude<ScopeOutcome, { readonly result: GrepToolError }>,
  scopes: Array<GrepScope>,
  machines: Array<MachineGrepScope>,
  ordinal: number,
): number {
  if ('machine' in outcome) {
    machines.push({ ...outcome.machine, index: ordinal });

    return ordinal + 1;
  }

  // One expansion mixes host and Machine packages; preserve their package order.
  for (const resolved of orderedExpansion(outcome)) {
    if (isMachineGrepScope(resolved))
      machines.push({ ...resolved, index: ordinal });
    else scopes.push({ ...resolved, index: ordinal });

    ordinal += 1;
  }

  return ordinal;
}

/**
 * One expansion's segments in package order, whatever their backend. A package
 * expansion numbers its segments; a Knowledge one shares the submitted index,
 * whose stable sort keeps the Space order it listed.
 */
function orderedExpansion(
  outcome: ResolvedScopes,
): ReadonlyArray<GrepScope | MachineGrepScope> {
  return [...outcome.scopes, ...(outcome.machines ?? [])].sort(
    (left, right) => left.index - right.index,
  );
}

async function resolveScope(request: ScopeRequest): Promise<ScopeOutcome> {
  const { scope } = request;
  const parsed = parsePathScheme(scope);

  const scheme =
    isFileAlias(scope) || parsed === undefined
      ? HOST_PATH_SCHEME
      : parsed.scheme;

  const adapter = searchAdapterOf(scheme);

  if (adapter === undefined) {
    return {
      result: unsearchableSchemeResult(parsed?.scheme ?? scheme),
    };
  }

  const mode = request.args.literal ? 'literal' : 'regex';

  if (!adapter.modes.includes(mode))
    return {
      result: invalidPathResult('This path scheme cannot be searched.'),
    };

  if (adapter.source !== 'walked')
    return {
      result: invalidPathResult('This path scheme cannot be walked.'),
    };

  const parsedFilter = parseSearchScopeFilter(adapter, scope);

  if ('error' in parsedFilter)
    return { result: invalidPathResult(parsedFilter.error) };

  return adapter.execute(mode, {
    ...request,
    scope: parsedFilter.scope,
  });
}

/**
 * One host scope: the locator rule places it on its Machine, lexical
 * normalization settles `.` and `..` before any policy text is read, and the
 * glob split sets where the walk starts. The placed Machine's daemon walks it,
 * whether that Machine is this process's own or another one (design D8).
 */
async function resolveHostScope(request: ScopeRequest): Promise<ScopeOutcome> {
  const { context, scope } = request;
  const target = resolveMachinePath(scope, locatorContext(context));

  if (target.kind !== 'machine')
    return {
      result: invalidPathResult(
        target.kind === 'invalid'
          ? target.message
          : 'This path scheme cannot be searched.',
      ),
    };

  return resolvePlacedScope({ ...request, target });
}

export function machineBackendUnavailable(
  context: ToolContext,
  scope: string,
): boolean {
  const scheme = scope.includes('://')
    ? scope.slice(0, scope.indexOf('://')).toLowerCase()
    : '';

  if (scheme === 'machine') return context.machines === undefined;

  return (
    currentMachine(locatorContext(context)) === undefined &&
    (scheme === '' || scope.startsWith('file:'))
  );
}

/**
 * One host scope after the locator rule placed it on its Machine: the text the
 * model wrote, the resolved target, and the call's own ordinal, admission, and
 * walk clock.
 */
type HostTarget = ScopeRequest & {
  readonly target: MachineTarget;
};

/**
 * One placed Machine scope: lexical normalization settles `.` and `..` before
 * any policy text is read, the glob split sets where the walk starts, and the
 * spelled locator text reaches that Machine's daemon, whether that Machine is
 * this process's own or another one (design D8).
 */
async function resolvePlacedScope(host: HostTarget): Promise<ScopeOutcome> {
  const { context, target } = host;
  // The resolver splits a valid read selector off a bare path; search parses no
  // selector, so the suffix stays the path text the model wrote.
  const normalized = normalizeHostScope(literalTargetPath(target));
  // A colon is path text here: search parses no read selector.
  const split = splitGrepScope(normalized);

  if ('error' in split)
    return { result: unsupportedGlobResult(split.operator) };

  // The scope text decodes the literal spellings the model's part carries,
  // exactly as the daemon's own parse does, then spells each glob character
  // back: a directory named `a[b]` must reach the daemon as scope text its
  // own parser reads as one literal path.
  const decoded = decodedHostPrefix(
    split.prefix,
    hostLiteralStart(host.scope, context.workspaceRoot?.current(), target.path),
  );

  const literal = formatMachineLocator(target.name, decoded) ?? split.prefix;

  return resolveMachineScope({
    context,
    scope: `${spellGrepMachineScopeLocator(literal)}${split.globSuffix ?? ''}`,
    index: host.index,
    admission: host.admission,
    deadlineAt: host.deadlineAt,
  });
}

/**
 * The seven literal spellings decode in the prefix only, after the glob cut,
 * so a reported `%5B` names the directory and no encoded bracket is refused
 * as a glob operator. Only the model-supplied part decodes: a Workspace root
 * is a real path, so its own `%25` must survive.
 */
function decodedHostPrefix(
  encodedPrefix: string,
  literalStart: number,
): string {
  return (
    encodedPrefix.slice(0, literalStart) +
    decodeGrepLiteralSpelling(encodedPrefix.slice(literalStart))
  );
}

/**
 * Project one scope to the prefix policy matches as an allow, plus the decoded
 * absolute path a reject written as a bare path also matches.
 */
export function projectGrepScope(
  scope: string,
  context: LocatorContext = {},
): ProjectedGrepScope {
  const parsed = parsePathScheme(scope);
  const adapter = searchAdapterOf(parsed?.scheme ?? HOST_PATH_SCHEME);

  const filtered =
    adapter === undefined ? undefined : parseSearchScopeFilter(adapter, scope);

  return projectScope(
    filtered !== undefined && 'scope' in filtered ? filtered.scope : scope,
    context,
    (scheme) => searchAdapterOf(scheme),
  );
}

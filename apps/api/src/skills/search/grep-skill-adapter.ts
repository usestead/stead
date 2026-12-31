import { Buffer } from 'node:buffer';

import {
  splitGrepScope,
  parsePathScheme,
  type GrepScope,
} from '@workspace/native-file-tools';

import {
  hasGlobOperator,
  invalidPathResult,
  projectAuthorityScope,
  selectorColonResult,
  unsupportedGlobResult,
  type GrepToolError,
  type MachineGrepScope,
  type ScopeOutcome,
  type SearchAdapter,
  type SearchAdapterCall,
  type SearchAdapterMode,
  type ToolContext,
} from '../../sdk';
import { SKILL_LOCATOR_IDENTITY } from '../reading/skill-locator';
import { isValidSkillName } from '@workspace/runtime-safety';
import {
  type SkillCatalogEntry,
  type SkillCatalogSnapshot,
} from '../skill-catalog';
import {
  NO_SKILL_SELECTION,
  skillCatalogUnavailableResult,
  skillNotFoundResult,
  skillRequiresSelectionResult,
  skillUnavailableResult,
  type SkillSelection,
} from '../skill-target';
import { workspaceSkillSources } from '../workspace-skill-sources';
import { resolveSkillPackage } from './grep-skill-package';

export const skillSearchAdapter: SearchAdapter = {
  source: 'walked',
  scheme: SKILL_LOCATOR_IDENTITY.schemes[0],
  modes: ['regex', 'literal'],
  refuse: (_scope, rest) => refuseUnsearchableSkillScope(rest),
  project: (scope) => projectAuthorityScope(scope, SKILL_LOCATOR_IDENTITY),
  execute: (_mode: SearchAdapterMode, call: SearchAdapterCall) =>
    resolveSkillScope(call, parsePathScheme(call.scope)?.rest ?? ''),
};

type ScopeRequest = SearchAdapterCall;

type SkillCall = Pick<ScopeRequest, 'context' | 'admission' | 'deadlineAt'>;

function refuseUnsearchableSkillScope(rest: string): GrepToolError | undefined {
  const separator = rest.indexOf('/');
  const name = separator < 0 ? rest : rest.slice(0, separator);
  const rawPath = separator < 0 ? '' : rest.slice(separator + 1);

  if (name.includes(':') || rawPath.includes(':'))
    return selectorColonResult('skill');

  if (hasGlobOperator(name))
    return invalidPathResult('A skill name cannot hold a glob.');
  const split = splitGrepScope(rawPath);

  return 'error' in split ? unsupportedGlobResult(split.operator) : undefined;
}

async function resolveSkillScope(
  request: ScopeRequest,
  rest: string,
): Promise<ScopeOutcome> {
  const { context, index, admission, deadlineAt } = request;

  if (rest.length === 0) return resolveEverySkill(request);
  const refused = refuseUnsearchableSkillScope(rest);

  if (refused !== undefined) return { result: refused };
  const separator = rest.indexOf('/');
  const name = separator < 0 ? rest : rest.slice(0, separator);
  const rawPath = separator < 0 ? '' : rest.slice(separator + 1);

  if (!isValidSkillName(name)) {
    return { result: invalidPathResult('The skill locator is invalid.') };
  }

  const entry = readableSkillPackage(context, name);

  if ('result' in entry) return entry;

  return resolveSkillPackage({
    context,
    skillDirectory: entry.skillDirectory,
    name: entry.name,
    rawPath,
    index,
    admission,
    deadlineAt,
  });
}

type ReadableSkillPackage = {
  readonly name: string;
  readonly skillDirectory: string;
};

function readableSkillPackage(
  context: ToolContext,
  name: string,
): ReadableSkillPackage | { readonly result: GrepToolError } {
  const snapshot = readSkillCatalog(context);

  if ('result' in snapshot) return snapshot;
  const entry = snapshot.entries.find((candidate) => candidate.name === name);

  if (entry === undefined) return { result: skillNotFoundResult() };

  if (!entry.available || entry.skillDirectory === null) {
    return { result: skillUnavailableResult() };
  }

  if (!entry.proactive && !selectionOf(context).has(entry.name)) {
    return { result: skillRequiresSelectionResult(entry.name) };
  }

  return { name: entry.name, skillDirectory: entry.skillDirectory };
}

async function resolveEverySkill(request: ScopeRequest): Promise<ScopeOutcome> {
  const { context, admission, deadlineAt } = request;

  if (context.skillCatalog === undefined) return { scopes: [], machines: [] };
  const snapshot = readSkillCatalog(context);

  if ('result' in snapshot) return snapshot;
  const selection = selectionOf(context);

  const packages = snapshot.entries
    .filter((entry) => entry.proactive || selection.has(entry.name))
    .sort((left, right) =>
      Buffer.compare(
        Buffer.from(left.name, 'utf8'),
        Buffer.from(right.name, 'utf8'),
      ),
    );

  const scopes: Array<GrepScope> = [];
  const machines: Array<MachineGrepScope> = [];
  let ordinal = request.index;

  for (const entry of packages) {
    const outcome = await expandSkill(
      { context, admission, deadlineAt },
      entry,
      ordinal,
    );

    if ('result' in outcome) return outcome;

    if ('machine' in outcome) machines.push(outcome.machine);
    else scopes.push(...outcome.scopes);

    ordinal += 1;
  }

  return { scopes, machines };
}

function expandSkill(
  call: SkillCall,
  entry: SkillCatalogEntry,
  index: number,
): Promise<ScopeOutcome> {
  const { context } = call;

  if (!entry.available || entry.skillDirectory === null) {
    return Promise.resolve({ result: skillUnavailableResult() });
  }

  return resolveSkillPackage({
    context,
    skillDirectory: entry.skillDirectory,
    name: entry.name,
    rawPath: '',
    index,
    admission: call.admission,
    deadlineAt: call.deadlineAt,
  });
}

function selectionOf(context: ToolContext): SkillSelection {
  return context.skillSelection ?? NO_SKILL_SELECTION;
}

function readSkillCatalog(
  context: ToolContext,
): SkillCatalogSnapshot | { readonly result: GrepToolError } {
  const catalog = context.skillCatalog;

  if (catalog === undefined) return { result: skillCatalogUnavailableResult() };
  const root = context.workspaceRoot?.current();

  const snapshot = catalog.getSnapshot(
    root === undefined ? undefined : workspaceSkillSources(root),
  );

  return snapshot.available
    ? snapshot
    : { result: skillCatalogUnavailableResult() };
}

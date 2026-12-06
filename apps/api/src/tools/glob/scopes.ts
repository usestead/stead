import { posix } from 'node:path';
import { z } from 'zod';
import type { UnknownRecord } from '@workspace/runtime-safety';
import {
  formatMachineLocator,
  isMachineLocator,
} from '../../locators/machine-locator';
import {
  locatorContext,
  resolveMachinePath,
  type MachineTarget,
} from '../../machines/workspace-path';
import {
  admitPermission,
  evaluateCanonicalWithRejectTexts,
} from '../permissions/admit';
import {
  type ToolAdmission,
  type ToolContext,
  type ToolErrorResult,
} from '../types';

const SCOPE_FIELD = 'scopes';

export const scopesSchema = z
  .array(z.string().min(1))
  .min(1)
  .max(16)
  .optional();

type Scope = MachineTarget & { readonly submitted: string };

export function validGlobPattern(pattern: string): boolean {
  return (
    Buffer.byteLength(pattern) <= 512 &&
    !/[[\]{}]/u.test(pattern) &&
    !pattern.includes('\0') &&
    !/%(?!2a|3f|5b|5d|7b|7d|25)/iu.test(pattern) &&
    pattern
      .split('/')
      .every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

function scopeRefusal(message: string): ToolErrorResult {
  return { status: 'error', type: 'invalid_input', message };
}

export function globScopes(
  args: UnknownRecord,
  context: ToolContext,
): ReadonlyArray<Scope> | ToolErrorResult {
  const facts = locatorContext(context);
  const submitted = scopesSchema.safeParse(args[SCOPE_FIELD]);

  if (!submitted.success) return scopeRefusal('Supply 1 to 16 literal scopes.');

  const values =
    submitted.data ??
    (facts.workspaceRoot === undefined ? [] : [facts.workspaceRoot]);

  if (values.length === 0)
    return scopeRefusal('Name a directory scope or enter a Workspace.');

  const scopes: Array<Scope> = [];

  const source = submitted.data === undefined ? 'workspace' : 'submitted';

  for (const value of values) {
    const scope = globScope(value, facts, source);

    if (scope === undefined)
      return scopeRefusal(
        'A scope must name a Machine directory without a selector or glob operator.',
      );
    scopes.push(scope);
  }

  return scopes;
}

function globScope(
  submitted: string,
  facts: ReturnType<typeof locatorContext>,
  source: 'workspace' | 'submitted',
): Scope | undefined {
  if (
    !submitted ||
    (source === 'submitted' && /[*?[\]{}]/u.test(submitted)) ||
    submitted.includes('\0') ||
    /^file:/iu.test(submitted)
  )
    return undefined;

  const literal =
    source === 'workspace' || isMachineLocator(submitted)
      ? submitted
      : submitted.replaceAll(/%(2a|3f|5b|5d|7b|7d|25)/giu, (code) =>
          decodeURIComponent(code),
        );

  const target = resolveMachinePath(literal, facts);

  if (target.kind !== 'machine' || target.selector !== undefined)
    return undefined;
  const path = posix.resolve(target.path);
  const locator = formatMachineLocator(target.name, path);

  return locator === undefined
    ? undefined
    : { ...target, path, locator, submitted };
}

export const globAdmission: ToolAdmission = {
  refuse: (args, context) => {
    const scopes = globScopes(args, context);

    return 'status' in scopes ? scopes : undefined;
  },
  evaluate: (args, context) => {
    const scopes = globScopes(args, context);

    if ('status' in scopes) return undefined;

    return admitPermission(context, (evaluate) => {
      const call = (scope: string) => ({
        toolId: 'glob',
        args: { ...args, [SCOPE_FIELD]: scope },
      });

      let decision = evaluate({ toolId: 'glob', args });

      for (const scope of scopes) {
        decision = evaluateCanonicalWithRejectTexts(evaluate, {
          canonical: call(scope.locator),
          rejectTexts: [call(scope.submitted), call(scope.path)],
        });

        if (decision.decision === 'reject') break;
      }

      return decision;
    });
  },
};

import { randomUUID } from 'node:crypto';

import { Logger } from '@nestjs/common';
import { isRecord } from '@workspace/runtime-safety';

import { toolRegistry } from '../registry';
import { resolveJsonSchema } from '../schema-utils';
import { compileToolPermissionMap } from './compile-permissions';
import {
  declaredStringProperties,
  schemaPermitsString,
} from './declared-fields';
import { PermissionCompileError } from './limits';
import {
  type CompiledPolicy,
  type PermissionMatcher,
  type ToolPermissionMap,
} from './types';

const logger = new Logger('ToolPermissions');

/**
 * Evaluator identity recorded once in startup diagnostics so a stored decision's
 * policy id can be correlated with the process that produced it. Bump on any
 * matching-semantics change.
 */
export const PERMISSION_EVALUATOR_VERSION =
  're2js-2.8.6/tool-call-permissions-v2';

/**
 * Build the immutable per-process policy (openspec/changes/tool-call-permissions
 * D2/D5). Resolves every configured code-owned tool's input schema, fails
 * startup on an incompatible field, compiles all patterns, freezes the policy,
 * and stamps an opaque policy-instance id independent of policy contents.
 *
 * Await this before serving requests or claiming jobs: a rejected promise must
 * abort bootstrap rather than run with a partially compiled policy.
 */
export async function buildToolPermissionPolicy(
  permissions: ToolPermissionMap,
  ownerServerAllowCalls = false,
): Promise<CompiledPolicy> {
  await validateCodeOwnedFields(permissions);

  const policy = compileToolPermissionMap(
    permissions,
    randomUUID(),
    ownerServerAllowCalls,
  );

  logger.log(
    `Tool permission policy ${policy.id} compiled (evaluator ${PERMISSION_EVALUATOR_VERSION}).`,
  );

  return policy;
}

/** Code-owned fields must exist and be string-capable; a configured MCP field
 *  is validated against its admitted declaration at execution instead. */
async function validateCodeOwnedFields(
  permissions: ToolPermissionMap,
): Promise<void> {
  for (const [toolId, group] of Object.entries(permissions)) {
    if (toolId.startsWith('mcp__')) continue;
    const tool = toolRegistry().get(toolId);

    if (tool === undefined) continue;
    const document = await resolveJsonSchema(tool.inputSchema);

    const allowedFields = new Set(declaredStringProperties(document));
    const properties = document['properties'];
    const scopes = isRecord(properties) ? properties['scopes'] : undefined;

    // These tools judge their string array one projected directory at a time.
    const scopeField =
      tool.admission?.evaluate !== undefined &&
      isRecord(scopes) &&
      scopes['type'] === 'array' &&
      schemaPermitsString(scopes['items'])
        ? 'scopes'
        : undefined;

    if (scopeField !== undefined) allowedFields.add(scopeField);

    const pathField =
      scopeField ?? (isPathFieldTool(toolId) ? PATH_FIELDS[toolId] : undefined);

    assertMatcherFields({
      toolId,
      list: 'allow',
      matcher: group.allow,
      allowedFields,
      pathField,
    });
    assertMatcherFields({
      toolId,
      list: 'reject',
      matcher: group.reject,
      allowedFields,
      pathField,
    });
  }
}

/**
 * The path parameter each tool decides on with a Machine locator (design D7).
 * A regex on one of these that is anchored at a bare root — `^/` — could only
 * ever miss, because every Machine value is matched as its `machine://`
 * locator; it fails startup instead of silently never matching.
 */
const PATH_FIELDS = {
  read: 'path',
  edit: 'path',
  write: 'path',
  enter_workspace: 'path',
  bash: 'cwd',
} satisfies Readonly<Record<string, string>>;

/** Whether a tool id names a tool whose path parameter is decided on. */
function isPathFieldTool(toolId: string): toolId is keyof typeof PATH_FIELDS {
  return toolId in PATH_FIELDS;
}

const BARE_ROOT_ANCHOR = '^/';

const BARE_ROOT_HINT =
  'a regex on a path parameter must not start with "^/": every Machine value ' +
  'is matched as its machine:// locator, so write the rule against it instead ' +
  '(e.g. ^machine://[^/]+/srv/docs(/|$) for that path on every Machine).';

function assertMatcherFields(input: {
  readonly toolId: string;
  readonly list: 'allow' | 'reject';
  readonly matcher: PermissionMatcher | undefined;
  readonly allowedFields: ReadonlySet<string>;
  readonly pathField: string | undefined;
}): void {
  const { toolId, list, matcher, allowedFields, pathField } = input;

  if (matcher === undefined || matcher === true) return;

  matcher.forEach((clause, index) => {
    if (!('field' in clause)) return;

    const clausePath = `tools.permissions.${toolId}.${list}[${index}]`;

    if (!allowedFields.has(clause.field)) {
      throw new PermissionCompileError(
        clausePath,
        `field "${clause.field}" is not a declared string input of tool "${toolId}"`,
      );
    }

    // A literal clause stays a substring match, so `"/opt/secret"` keeps
    // working on every Machine; only an anchored regex is refused.
    if (
      clause.field === pathField &&
      'regex' in clause &&
      clause.regex.startsWith(BARE_ROOT_ANCHOR)
    ) {
      throw new PermissionCompileError(clausePath, BARE_ROOT_HINT);
    }
  });
}

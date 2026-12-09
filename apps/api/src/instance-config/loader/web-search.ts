import { type RawInstanceConfig } from '../stead-config';
import type {
  RawWebSearchConfig,
  RawWebSearchEngineEntry,
  WebSearchConfig,
  WebSearchEngineConfig,
  WebSearchEngineEntry,
} from '../web-search-config';
import {
  isAggregateEngine,
  isRawAggregateEngine,
  WEB_SEARCH_FETCH_LIMIT_DEFAULT,
} from '../web-search-config';
import { InstanceConfigError } from '@workspace/config-interpolation';
import {
  isRecord,
  isString,
  type UnknownRecord,
} from '@workspace/runtime-safety';
import {
  type WebSearchEngineSettingReader,
  findWebSearchEngine,
  type WebSearchEngineDefinition,
} from '../../tools/web-search';
import { type SystemModelCatalogEntry } from '../../models/model-catalog';
import {
  INTERPOLATION_TOKEN_SYNTAX,
  type LoaderContext,
  requireNonBlankString,
  requireResolvedNumber,
  resolveNullableString,
  resolveNumeric,
} from './primitives';
import { resolveToolRerank } from './tools';

/** Resolve the configured web-search engines and the tool's own rerank block. */
export function resolveWebSearch(
  raw: RawInstanceConfig | undefined,
  { env, credentials }: LoaderContext,
  models: ReadonlyArray<SystemModelCatalogEntry>,
  decisionModelIds: ReadonlySet<string>,
): WebSearchConfig | undefined {
  const section = raw?.webSearch;

  if (section === undefined) {
    return undefined;
  }

  const modelsById = new Map(models.map((model) => [model.id, model]));

  const engines = resolveWebSearchEngines(
    section.engines,
    { env, credentials },
    modelsById,
  );

  assertWebSearchChain(section.chain, engines);

  const rerank = resolveToolRerank(
    section.rerank,
    'webSearch.rerank',
    env,
    decisionModelIds,
  );

  return {
    engines,
    chain: section.chain,
    fetchLimit: section.fetchLimit ?? WEB_SEARCH_FETCH_LIMIT_DEFAULT,
    ...(rerank !== undefined && { rerank }),
  };
}

type RawEngineEntry = Exclude<RawWebSearchEngineEntry, { type: 'aggregate' }>;

function resolveWebSearchTimeout(
  entry: RawEngineEntry,
  entryPath: string,
  env: NodeJS.ProcessEnv,
): number {
  const timeoutPath = `${entryPath}.timeoutSeconds`;

  return requireResolvedNumber(
    resolveNumeric({
      configPath: timeoutPath,
      present: entry.timeoutSeconds !== undefined,
      raw: entry.timeoutSeconds,
      builtInDefault: 60,
      nullable: false,
      env,
    }),
    timeoutPath,
  );
}

/**
 * Every code point Unicode treats as a mandatory line break: LF, VT, FF, CR,
 * NEL, LS, PS. The catalog places an engine id and its description on a line of
 * their own, so a value that carries one would start a line of its own inside
 * it. A code-point set rather than a character class: `\s` would also match
 * ordinary spaces, and a literal control-character class trips the lint rule
 * against control characters in regular expressions.
 */
const LINE_BREAK_CODE_POINTS: ReadonlySet<number> = new Set([
  0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x20_28, 0x20_29,
]);

function hasLineBreak(value: string): boolean {
  for (const character of value) {
    if (LINE_BREAK_CODE_POINTS.has(character.codePointAt(0)!)) return true;
  }

  return false;
}

/**
 * Resolve one engine's optional model-facing `description`. The value reaches
 * the model, so it is literal text: an interpolation token could carry a
 * credential into the declared description, and a line break would break the
 * catalog entry it belongs to.
 */
function resolveWebSearchDescription(
  entry: RawWebSearchEngineEntry,
  entryPath: string,
): string | undefined {
  const description = entry.description;

  if (description === undefined) return undefined;
  const descriptionPath = `${entryPath}.description`;

  if (INTERPOLATION_TOKEN_SYNTAX.test(description)) {
    throw new InstanceConfigError(
      `${descriptionPath}: engine descriptions are literal text and do not support interpolation`,
    );
  }

  if (hasLineBreak(description)) {
    throw new InstanceConfigError(`${descriptionPath}: must be one line`);
  }

  return description;
}

/**
 * Check one engine id. The catalog prints the id as the model-facing key of
 * its entry, so it must stay one line and spell itself exactly as the tool
 * accepts it: a tag-shaped id would be neutralized in the catalog and could
 * then never be selected.
 */
function assertWebSearchEngineId(id: string, idPath: string): void {
  if (hasLineBreak(id)) {
    throw new InstanceConfigError(`${idPath}: must be one line`);
  }

  if (/[<>]/u.test(id)) {
    throw new InstanceConfigError(`${idPath}: must not contain angle brackets`);
  }
}

function resolveWebSearchEngines(
  entries: RawWebSearchConfig['engines'],
  { env, credentials }: LoaderContext,
  modelsById: ReadonlyMap<string, SystemModelCatalogEntry>,
): ReadonlyArray<WebSearchEngineConfig> {
  const seenEngineIds = new Set<string>();

  const engines = entries.map((entry, index) => {
    assertWebSearchEngineId(entry.id, `webSearch.engines[${index}].id`);

    if (seenEngineIds.has(entry.id)) {
      throw new InstanceConfigError(
        `webSearch.engines: duplicate engine id "${entry.id}"`,
      );
    }

    seenEngineIds.add(entry.id);

    const entryPath = `webSearch.engines[${entry.id}]`;
    const description = resolveWebSearchDescription(entry, entryPath);

    if (isRawAggregateEngine(entry))
      return {
        id: entry.id,
        type: entry.type,
        engines: entry.engines,
        ...(description !== undefined && { description }),
      };
    const timeoutSeconds = resolveWebSearchTimeout(entry, entryPath, env);

    return {
      ...resolveWebSearchEngine(
        entry,
        entryPath,
        timeoutSeconds,
        { env, credentials },
        modelsById,
      ),
      ...(description !== undefined && { description }),
    };
  });

  assertAggregateChildren(engines);

  return engines;
}

function assertAggregateChildren(
  engines: ReadonlyArray<WebSearchEngineConfig>,
): void {
  const enginesById = new Map(engines.map((engine) => [engine.id, engine]));

  for (const engine of engines) {
    if (!isAggregateEngine(engine)) {
      continue;
    }

    const childrenPath = `webSearch.engines[${engine.id}].engines`;

    for (const childId of engine.engines) {
      const child = enginesById.get(childId);

      if (child === undefined) {
        throw new InstanceConfigError(
          `${childrenPath}: unknown engine id "${childId}"`,
        );
      }

      if (isAggregateEngine(child)) {
        throw new InstanceConfigError(
          `${childrenPath}: child "${childId}" must not be an aggregate`,
        );
      }
    }
  }
}

/**
 * The registered definition of one entry's `type`. Runs before schema
 * validation too, whose closed `type` list could only say "must match one of";
 * neither tells the operator that the type is the problem.
 */
function engineDefinition(
  type: string,
  typePath: string,
): WebSearchEngineDefinition {
  const definition = findWebSearchEngine(type);

  if (definition === undefined) {
    throw new InstanceConfigError(`${typePath}: unknown engine type "${type}"`);
  }

  return definition;
}

/** Fails startup on an engine entry whose `type` no feature registered. */
export function assertWebSearchEngineTypes(raw: UnknownRecord): void {
  const section = raw.webSearch;
  const engines = isRecord(section) ? section.engines : undefined;

  if (!Array.isArray(engines)) return;

  for (const [index, entry] of engines.entries()) {
    const type: unknown = isRecord(entry) ? entry.type : undefined;

    if (isString(type) && type !== 'aggregate') {
      engineDefinition(type, `webSearch.engines[${index}].type`);
    }
  }
}

function settingReader(
  entry: RawEngineEntry,
  entryPath: string,
  { env, credentials }: LoaderContext,
  modelsById: ReadonlyMap<string, SystemModelCatalogEntry>,
): WebSearchEngineSettingReader {
  const optional = (setting: string, secret: boolean) =>
    resolveNullableString({
      configPath: `${entryPath}.${setting}`,
      present: entry[setting] !== undefined,
      raw: entry[setting],
      env,
      ...(secret && { onResolved: credentials.onSecret }),
    }) ?? undefined;

  const fail = (setting: string, message: string): never => {
    throw new InstanceConfigError(`${entryPath}.${setting}: ${message}`);
  };

  return {
    secret: (setting) =>
      requireNonBlankString(
        `${entryPath}.${setting}`,
        entry[setting],
        env,
        credentials.onSecret,
      ),
    optionalSecret: (setting) => optional(setting, true),
    string: (setting) =>
      requireNonBlankString(`${entryPath}.${setting}`, entry[setting], env),
    optionalString: (setting) => optional(setting, false),
    // The schema already holds the value to its allowed set.
    literal: (setting, allowed) =>
      allowed.find((candidate) => candidate === entry[setting]),
    model: (setting) => {
      const id = entry[setting];
      const model = isString(id) ? modelsById.get(id) : undefined;

      return model ?? fail(setting, `unknown model id "${String(id)}"`);
    },
    fail,
  };
}

function resolveWebSearchEngine(
  entry: RawEngineEntry,
  entryPath: string,
  timeoutSeconds: number,
  context: LoaderContext,
  modelsById: ReadonlyMap<string, SystemModelCatalogEntry>,
): WebSearchEngineEntry {
  const definition = engineDefinition(entry.type, `${entryPath}.type`);

  return {
    id: entry.id,
    type: entry.type,
    ...definition.resolve(settingReader(entry, entryPath, context, modelsById)),
    timeoutSeconds,
  };
}

function assertWebSearchChain(
  chain: ReadonlyArray<string>,
  engines: ReadonlyArray<WebSearchEngineConfig>,
): void {
  const engineIds = new Set(engines.map((entry) => entry.id));

  for (const id of chain) {
    if (!engineIds.has(id)) {
      throw new InstanceConfigError(
        `webSearch.chain: unknown engine id "${id}"`,
      );
    }
  }
}

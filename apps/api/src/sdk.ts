// The SDK entry: the one file feature code imports the extension surface
// through (docs/adr/2026-12-03-tools-register-through-an-internal-sdk.md).
// This file is the declared public entry, so it re-exports; that is the one
// sanctioned exception to "no barrels". It holds export declarations only.
//
// It exports what a feature needs to author a contribution and nothing of the
// host lifecycle: no install, freeze or discard, no point definition, no
// admission internals, no host-capability mark. `sdk.test.ts` snapshots the
// export names, so a change to this surface is a reviewed diff. Nothing is
// published and no shape here is frozen. The `sdk-sources-reach-no-infrastructure`
// and `features-import-through-sdk` rules in `.dependency-cruiser.cjs` keep the
// surface off `db/`, Nest and Drizzle, and keep features importing through here.
export { contribute } from './features/extension-point';

export { type Feature, defineFeature } from './features/feature';

export { LOCATOR_IDENTITY_POINT } from './locators/locator-identity';

export {
  formatMachineLocator,
  MACHINE_LOCATOR_IDENTITY,
  parseMachineLocator,
} from './tools/search';

export type {
  LocatorIdentity,
  ParsedLocator,
} from './locators/locator-spelling';

export {
  MONITOR_SOURCE_POINT,
  type MonitorSourceContribution,
} from './runs/monitor-source-point';

export { PROMPT_SECTION_POINT } from './prompts/prompt-section';

export type {
  PromptSection,
  PromptSectionContext,
} from './prompts/prompt-section';

export {
  LOCATOR_READER_POINT,
  type LocatorReader,
  type NativeCall,
  unknownSchemeResult,
} from './tools/locator-reader';

export { TOOL_POINT } from './tools/registry';

export {
  SEARCH_ADAPTER_POINT,
  GrepScopeFailure,
  invalidPathResult,
  isGrepToolError,
  notFoundResult,
  projectAuthorityScope,
  resolveParsedMachineScope,
  selectorColonResult,
  unsupportedGlobResult,
  buildScope,
  hasGlobOperator,
  joinedPath,
  splitScopePath,
  type GrepEntry,
  type GrepReadAdmission,
  type GrepToolError,
  type GrepWalkPort,
  type MachineGrepScope,
  type ScopeOutcome,
  type ScopeProbe,
  type SearchAdapter,
  type SearchAdapterCall,
  type SearchAdapterMode,
  type SearchProducerResult,
} from './tools/search';

export type { Tool, ToolContext, ToolResult } from './tools/types';

export {
  WEB_SEARCH_ENGINE_POINT,
  type WebSearchEngineDeps,
  type WebSearchEngineSettingReader,
  type WebSearchEngineDefinition,
} from './tools/web-search';

export {
  WEB_ADAPTER_POINT,
  type WebAdapter,
  type WebAdapterDefinition,
  type WebAdapterIo,
  type WebAdapterOutcome,
} from './web/web-adapters';

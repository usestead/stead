// The web search engine extension's interface: the point, the contract a
// definition implements, and the lookup the instance-config loader resolves
// entries through. src/sdk.ts and instance-config import it. It imports no
// engine implementation, so loading the configuration does not load the
// engines.
export {
  type WebSearchEngineDeps,
  type WebSearchEngineSettingReader,
  findWebSearchEngine,
  WEB_SEARCH_ENGINE_POINT,
  type WebSearchEngineDefinition,
} from './web-search/engine-point';

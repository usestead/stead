import {
  contribute,
  defineFeature,
  PROMPT_SECTION_POINT,
  TOOL_POINT,
  WEB_SEARCH_ENGINE_POINT,
} from '../sdk';
import { webSearchPromptSection } from './web-search/catalog';
import { BRAVE_ENGINE } from './web-search/engines/brave';
import { DEEPSEEK_ENGINE } from './web-search/engines/deepseek';
import { DUCKDUCKGO_ENGINE } from './web-search/engines/duckduckgo';
import { EXA_MCP_ENGINE } from './web-search/engines/exa/mcp';
import { EXA_ENGINE } from './web-search/engines/exa/rest';
import { MODEL_HOSTED_ENGINE } from './web-search/engines/model-hosted/engine';
import { PARALLEL_MCP_ENGINE } from './web-search/engines/parallel/mcp';
import { PARALLEL_ENGINE } from './web-search/engines/parallel/rest';
import { PERPLEXITY_ENGINE } from './web-search/engines/perplexity';
import { SEARXNG_ENGINE } from './web-search/engines/searxng';
import { YANDEX_ENGINE } from './web-search/engines/yandex/engine';
import { webSearchTool } from './web-search/tool';

export const webSearchFeature = defineFeature({
  id: 'web-search',
  contributes: [
    contribute(TOOL_POINT, webSearchTool),
    contribute(PROMPT_SECTION_POINT, webSearchPromptSection),
    ...[
      BRAVE_ENGINE,
      DEEPSEEK_ENGINE,
      DUCKDUCKGO_ENGINE,
      EXA_ENGINE,
      EXA_MCP_ENGINE,
      MODEL_HOSTED_ENGINE,
      PARALLEL_ENGINE,
      PARALLEL_MCP_ENGINE,
      PERPLEXITY_ENGINE,
      SEARXNG_ENGINE,
      YANDEX_ENGINE,
    ].map((engine) => contribute(WEB_SEARCH_ENGINE_POINT, engine)),
  ],
});

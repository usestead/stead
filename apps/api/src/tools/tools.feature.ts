import {
  contribute,
  defineFeature,
  LOCATOR_IDENTITY_POINT,
  LOCATOR_READER_POINT,
  MACHINE_LOCATOR_IDENTITY,
  SEARCH_ADAPTER_POINT,
  TOOL_POINT,
  WALKED_SEARCH_ADAPTERS,
} from '../sdk';
import { WALKED_SEARCH_ADAPTERS } from './walked-search-adapters';

import { ARTIFACT_LOCATOR_IDENTITY } from './artifact-locator';
import { bashTool } from './bash';
import { nativeGrepTool } from './grep';
import { searchTool } from './search-tool';

import {
  LOCATOR_READERS,
  nativeEditTool,
  nativeReadTool,
  nativeWriteTool,
} from './native-files';

import { searchConversationsTool } from './search-conversations';
import { stopTool } from './stop';
import { waitTool } from './wait';
import { enterWorkspaceTool, exitWorkspaceTool } from './workspace';

/**
 * The native tools, with chat recall and the locator grammars `read` accepts
 * on a Machine or an artifact; web search, Knowledge, and web reads are
 * theirs, and each adds its own scheme.
 */
export const toolsFeature = defineFeature({
  id: 'tools',
  contributes: [
    ...[
      nativeReadTool,
      nativeEditTool,
      nativeWriteTool,
      nativeGrepTool,
      searchTool,
      bashTool,
      stopTool,
      waitTool,
      enterWorkspaceTool,
      exitWorkspaceTool,
      searchConversationsTool,
    ].map((tool) => contribute(TOOL_POINT, tool)),
    ...[MACHINE_LOCATOR_IDENTITY, ARTIFACT_LOCATOR_IDENTITY].map((identity) =>
      contribute(LOCATOR_IDENTITY_POINT, identity),
    ),
    ...WALKED_SEARCH_ADAPTERS.map((adapter) =>
      contribute(SEARCH_ADAPTER_POINT, adapter),
    ),
    ...LOCATOR_READERS.map((reader) =>
      contribute(LOCATOR_READER_POINT, reader),
    ),
  ],
});

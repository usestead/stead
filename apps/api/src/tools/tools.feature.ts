import {
  contribute,
  defineFeature,
  LOCATOR_IDENTITY_POINT,
  LOCATOR_READER_POINT,
  MACHINE_LOCATOR_IDENTITY,
  SEARCH_ADAPTER_POINT,
  TOOL_POINT,
} from '../sdk';
import { WALKED_SEARCH_ADAPTERS } from './walked-search-adapters';

import { ARTIFACT_LOCATOR_IDENTITY } from './artifact-locator';
import { ARTIFACT_SEARCH_ADAPTER } from './artifacts/artifact-search-adapter';
import { bashTool } from './bash';
import { searchTool } from './search-tool';

import {
  LOCATOR_READERS,
  nativeEditTool,
  nativeReadTool,
  nativeWriteTool,
} from './native-files';

import { stopTool } from './stop';
import { waitTool } from './wait';
import { monitorTool } from './monitor';
import { linkTool, unlinkTool } from './link';
import { reportTool } from './report';
import { taskTool } from './task';
import { enterWorkspaceTool, exitWorkspaceTool } from './workspace';

/**
 * The native tools, with locator grammars `read` accepts on a Machine or an
 * artifact; web search, Knowledge, Chats, and web reads are registered by
 * their owning features.
 */
export const toolsFeature = defineFeature({
  id: 'tools',
  contributes: [
    ...[
      nativeReadTool,
      nativeEditTool,
      nativeWriteTool,
      searchTool,
      bashTool,
      stopTool,
      waitTool,
      monitorTool,
      linkTool,
      unlinkTool,
      reportTool,
      taskTool,
      enterWorkspaceTool,
      exitWorkspaceTool,
    ].map((tool) => contribute(TOOL_POINT, tool)),
    ...[MACHINE_LOCATOR_IDENTITY, ARTIFACT_LOCATOR_IDENTITY].map((identity) =>
      contribute(LOCATOR_IDENTITY_POINT, identity),
    ),
    ...WALKED_SEARCH_ADAPTERS.map((adapter) =>
      contribute(SEARCH_ADAPTER_POINT, adapter),
    ),
    contribute(SEARCH_ADAPTER_POINT, ARTIFACT_SEARCH_ADAPTER),
    ...LOCATOR_READERS.map((reader) =>
      contribute(LOCATOR_READER_POINT, reader),
    ),
  ],
});

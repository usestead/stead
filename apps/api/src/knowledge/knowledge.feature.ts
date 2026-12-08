import {
  contribute,
  defineFeature,
  LOCATOR_IDENTITY_POINT,
  LOCATOR_READER_POINT,
  SEARCH_ADAPTER_POINT,
  TOOL_POINT,
} from '../sdk';
import { knowledgeSearchAdapter } from './search/grep-knowledge-scope';
import { knowledgeSearchTool } from './search/knowledge-tools';
import { KNOWLEDGE_LOCATOR_IDENTITY } from './knowledge-locator';
import { executeKnowledge } from './reading/knowledge-reader';

export const knowledgeFeature = defineFeature({
  id: 'knowledge',
  dependsOn: ['tools'],
  contributes: [
    contribute(TOOL_POINT, knowledgeSearchTool),
    contribute(SEARCH_ADAPTER_POINT, knowledgeSearchAdapter),
    contribute(LOCATOR_IDENTITY_POINT, KNOWLEDGE_LOCATOR_IDENTITY),
    contribute(LOCATOR_READER_POINT, {
      identity: KNOWLEDGE_LOCATOR_IDENTITY,
      read: executeKnowledge,
    }),
  ],
});

import { contribute, defineFeature, TOOL_POINT } from '../sdk';
import { globTool } from './glob/glob-tool';

export const globFeature = defineFeature({
  id: 'glob',
  dependsOn: ['tools'],
  contributes: [contribute(TOOL_POINT, globTool)],
});

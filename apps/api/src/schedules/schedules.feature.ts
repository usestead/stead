import { contribute, defineFeature, TOOL_POINT } from '../sdk';
import { scheduleTool, unscheduleTool } from './tools/schedule-tools';

export const schedulesFeature = defineFeature({
  id: 'schedules',
  contributes: [scheduleTool, unscheduleTool].map((tool) =>
    contribute(TOOL_POINT, tool),
  ),
});

import { z } from 'zod';

import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import { type Tool } from './types';

type MonitorInput = { path: string; durationSeconds?: number };

export const monitorTool: Tool<MonitorInput> = {
  id: 'monitor',
  description: loadPackagedToolDescription('monitor'),
  classification: 'read_only',
  inputSchema: z.strictObject({
    path: z.string().min(1),
    durationSeconds: z.number().int().min(1).max(7200).optional(),
  }),
  async execute(context, input) {
    return (
      (await context.attachMonitor?.(context, input)) ?? {
        status: 'error',
        type: 'unavailable',
        message: 'A live capture baseline is unavailable.',
      }
    );
  },
};

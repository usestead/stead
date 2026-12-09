import { z } from 'zod';

import { loadPackagedTemplate } from '../prompts/template-engine';
import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import type { MonitorAttachmentFailure } from '../runs/monitor-source';
import { type Tool } from './types';

type MonitorInput = { path: string; durationSeconds?: number };

const renderFailure = loadPackagedTemplate<
  Record<MonitorAttachmentFailure, boolean>
>(__dirname, 'monitor-failure');

export const monitorTool: Tool<MonitorInput> = {
  id: 'monitor',
  description: loadPackagedToolDescription('monitor'),
  classification: 'read_only',
  inputSchema: z.strictObject({
    path: z.string().min(1),
    durationSeconds: z.number().int().min(1).max(7200).optional(),
  }),
  async execute(context, input) {
    const result = await context.attachMonitor?.(context, input);

    if (result?.status === 'success') return result;

    const type = result?.type ?? 'unavailable';

    return {
      status: 'error',
      type,
      message: renderFailure({
        invalid_path: type === 'invalid_path',
        invalid_duration: type === 'invalid_duration',
        not_found: type === 'not_found',
        job_settled: type === 'job_settled',
        limit: type === 'limit',
        unavailable: type === 'unavailable',
        permission_denied: type === 'permission_denied',
        source_changed: type === 'source_changed',
      }),
    };
  },
};

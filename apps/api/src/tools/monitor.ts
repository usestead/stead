import { z } from 'zod';

import { formatJobLocator, parseJobLocatorText } from '../jobs/job-locator';
import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import { type Tool } from './types';

type MonitorInput = { path: string; durationSeconds?: number };

const failureMessages = {
  invalid_path: 'Supply a bare job://bash-N locator from this Chat.',
  invalid_duration: 'Monitor duration must be from 1 through 7200 seconds.',
  not_found: 'No matching background Bash job is available in this Chat.',
  job_settled: 'That Bash job has already settled.',
  limit: 'This Chat already has eight active monitors.',
  unavailable: 'A live capture baseline is unavailable.',
  permission_denied: 'The monitor or its source is not permitted.',
  source_changed: 'The source changed while Stead took a baseline.',
};

export const monitorTool: Tool<MonitorInput> = {
  id: 'monitor',
  description: loadPackagedToolDescription('monitor'),
  classification: 'read_only',
  inputSchema: z.strictObject({
    path: z.string().min(1),
    durationSeconds: z.number().int().min(1).max(7200).optional(),
  }),
  async execute(context, input) {
    const result = (await context.bashJobs?.monitor(context, input)) ?? {
      state: 'unavailable' as const,
    };

    if (result.state !== 'armed')
      return {
        status: 'error',
        type: result.state,
        message: failureMessages[result.state],
      };

    const { monitor } = result;
    const locator = parseJobLocatorText(input.path);

    if (!locator)
      return {
        status: 'error',
        type: 'invalid_path',
        message: failureMessages.invalid_path,
      };

    return {
      status: 'success',
      id: monitor.id,
      source: formatJobLocator('bash', locator.seq),
      state: monitor.state,
      expiresAt: monitor.expiresAt.toISOString(),
      baseline: {
        stdout: monitor.stdoutBaseline,
        stderr: monitor.stderrBaseline,
      },
    };
  },
};

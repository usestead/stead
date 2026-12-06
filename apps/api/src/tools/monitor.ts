import { z } from 'zod';

import { ChatsRepository } from '../chats/chats-repository';
import { type Db } from '../db/tenant-db.service';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import { formatJobLocator, parseJobLocatorText } from '../jobs/job-locator';
import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import { type Tool, type ToolContext, type ToolResult } from './types';

export const monitorTool: Tool<{ job: string }> = {
  id: 'monitor',
  description: loadPackagedToolDescription('monitor'),
  classification: 'write_low_risk',
  inputSchema: z.strictObject({ job: z.string().min(1) }),
  async execute(context, input) {
    const locator = parseJobLocatorText(input.job);

    if (locator?.kind !== 'bash' || locator.output !== undefined)
      return {
        status: 'error',
        type: 'invalid_input',
        message: 'Supply a job://bash-N locator without an output part.',
      };

    return context.ownerDb.run((tx) => armMonitor(tx, context, locator.seq));
  },
};

async function armMonitor(
  tx: Db,
  context: ToolContext,
  seq: number,
): Promise<ToolResult> {
  const { chatId, userId } = context;
  const chat = await new ChatsRepository(tx).lock(chatId, userId);
  const jobs = new ChatJobsRepository(tx);

  const job =
    chat?.archivedAt === null
      ? await jobs.findByLocator(chatId, userId, 'bash', seq)
      : undefined;

  if (!job)
    return {
      status: 'error',
      type: 'not_found',
      message: 'The job was not found in this Chat.',
    };

  const locator = formatJobLocator(job.kind, job.seq);

  if (job.state !== 'running')
    return {
      status: 'success',
      job: locator,
      state: job.state,
      monitoring: false,
    };

  if (job.settings.monitor === undefined)
    await jobs.updateMonitor(job, {
      stdout: '0',
      stderr: '0',
      notices: 0,
      settings: context.jobSettings ?? {
        selector: job.settings.selector,
        permissionMode: 'default',
      },
    });

  return { status: 'success', job: locator, monitoring: true };
}

import { redactProtectedString } from '@workspace/runtime-safety';
import { z } from 'zod';

import {
  MAX_REPORT_DESCRIPTION_LENGTH,
  reportTypes,
  type ReportType,
} from '../db/schema';
import { loadPackagedTemplate } from '../prompts/template-engine';
import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import { ReportStore } from '../reports/report-store';
import { type Tool, type ToolContext } from './types';

type ReportInput = { type: ReportType; description: string };

type ReportFailure = 'not_found' | 'limit';

const renderFailure = loadPackagedTemplate<Record<ReportFailure, boolean>>(
  __dirname,
  'report-failure',
);

/** The source of a report, which only the worker sets. */
function sourceOf(context: ToolContext) {
  const { runId, toolCallId, productUserAgent } = context;

  if (
    runId === undefined ||
    toolCallId === undefined ||
    productUserAgent === undefined
  )
    throw new Error('report runs only inside a Run');

  return {
    ownerUserId: context.userId,
    chatId: context.chatId,
    runId,
    toolCallId,
    steadVersion: productUserAgent.replace(/^stead\//, ''),
  };
}

/**
 * `report` changes only a Chat-owned record, so it is read-only as `link` is,
 * and it finishes on an interrupt so the result equals what committed
 * (assistant-reports design D2).
 */
export const reportTool: Tool<ReportInput> = {
  id: 'report',
  description: loadPackagedToolDescription('report'),
  classification: 'read_only',
  interruptFate: () => 'finish',
  inputSchema: z.strictObject({
    type: z.enum(reportTypes),
    description: z.string().trim().min(1).max(MAX_REPORT_DESCRIPTION_LENGTH),
  }),
  async execute(context, { type, description }) {
    const source = sourceOf(context);

    // A redaction marker can be longer than the value it replaces.
    const redacted = redactProtectedString(
      description,
      context.configuredCredentials,
    ).slice(0, MAX_REPORT_DESCRIPTION_LENGTH);

    const result = await context.ownerDb.run((tx) =>
      new ReportStore(tx).record(source, { type, description: redacted }),
    );

    if (result.status === 'recorded')
      return { status: 'success', id: result.id };

    return {
      status: 'error',
      type: result.status,
      message: renderFailure({
        not_found: result.status === 'not_found',
        limit: result.status === 'limit',
      }),
    };
  },
};

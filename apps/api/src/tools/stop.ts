import { hostCapabilityTool } from './host-capability';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import { type ChatJob } from '../db/schema';
import { type Db } from '../db/tenant-db.service';
import { formatChatLocator, parseChatLocator } from '../chats/chat-locator';
import {
  SubagentsRepository,
  type SubagentState,
} from '../chats/subagents.repository';
import { ChatJobsRepository } from '../jobs/chat-jobs.repository';
import { retryRunTransaction } from '../runs/run-transaction';
import {
  formatJobLocator,
  parseJobLocatorText,
  type JobLocator,
} from '../jobs/job-locator';
import { notifyRunControl } from '../runs/run-control';
import { isTerminalRunStatus } from '../runs/run-status';
import { loadPackagedToolDescription } from '../prompts/tool-descriptions';
import { type Tool, type ToolContext, type ToolResult } from './types';

/** The stop wait shared by every target of one call (background-jobs D10). */
const STOP_WAIT_MS = 5000;
const STOP_POLL_MS = 250;

type StopInput = { jobs: Array<string> };

const NOT_FOUND: ToolResult = {
  status: 'error',
  type: 'not_found',
  message: 'A job or a subagent of this call does not exist in this Chat.',
};

type StopTargets = {
  readonly jobs: ReadonlyArray<JobLocator>;
  readonly subagentIds: ReadonlyArray<string>;
};

type StopRows = {
  readonly jobs: ReadonlyArray<ChatJob>;
  readonly subagents: ReadonlyArray<SubagentState>;
};

/** The Chat that a whole-Chat locator names, if `text` is one. */
function subagentIdOf(text: string): string | undefined {
  try {
    const locator = parseChatLocator(text);

    return locator.kind === 'index' && locator.selector === undefined
      ? locator.chatId
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Parse every locator before any read: a record locator of a job, or a locator
 * of a whole Chat. The output form and another scheme are one invalid input.
 */
function parseLocators(
  locators: ReadonlyArray<string>,
): StopTargets | undefined {
  const jobs: Array<JobLocator> = [];
  const subagentIds: Array<string> = [];

  for (const text of locators) {
    const job = parseJobLocatorText(text);
    const subagentId = subagentIdOf(text);

    if (job !== undefined && job.output === undefined) jobs.push(job);
    else if (subagentId !== undefined) subagentIds.push(subagentId);
    else return undefined;
  }

  return { jobs, subagentIds };
}

/** Every named job and subagent of the Chat, or undefined when one is not. */
async function findTargets(
  tx: Db,
  { chatId, userId }: ToolContext,
  targets: StopTargets,
): Promise<StopRows | undefined> {
  const jobs: Array<ChatJob> = [];
  const subagents: Array<SubagentState> = [];

  for (const { kind, seq } of targets.jobs) {
    const row = await new ChatJobsRepository(tx).findByLocator(
      chatId,
      userId,
      kind,
      seq,
    );

    if (row === undefined) return undefined;
    jobs.push(row);
  }

  for (const id of targets.subagentIds) {
    const [row] = await new SubagentsRepository(tx).list(chatId, userId, id);

    if (row === undefined) return undefined;
    subagents.push(row);
  }

  return { jobs, subagents };
}

async function requestJobStop(
  tx: Db,
  context: ToolContext,
  row: ChatJob,
): Promise<void> {
  if (row.state !== 'running') return;

  const requested = await new ChatJobsRepository(tx).requestStop(
    context.chatId,
    context.userId,
    row.id,
    'assistant',
  );

  if (requested !== undefined)
    await notifyRunControl(tx, {
      kind: 'job-stop',
      chatId: row.chatId,
      jobId: row.id,
      ownerUserId: row.ownerUserId,
    });
}

/** A Run that the owner started in a subagent is the work of the owner. */
const isOwnersWork = ({ run }: SubagentState): boolean =>
  !isTerminalRunStatus(run.status) && run.origin === 'owner';

/**
 * Resolve every target in the owner's scope, then record the requests, all in
 * one transaction. One unknown or foreign target ends the call before any
 * request: the lost-on-touch settlement is all that commits.
 */
function recordRequests(
  context: ToolContext,
  targets: StopTargets,
): Promise<StopRows | undefined> {
  return retryRunTransaction(() =>
    context.ownerDb.run(async (tx: Db) => {
      const rows = await findTargets(tx, context, targets);

      if (rows === undefined) return undefined;

      for (const row of rows.jobs) await requestJobStop(tx, context, row);

      for (const row of rows.subagents) {
        if (isTerminalRunStatus(row.run.status) || isOwnersWork(row)) continue;
        await context.cancelRun?.(tx, {
          runId: row.run.id,
          userId: context.userId,
        });
      }

      return rows;
    }),
  );
}

/** A settled job never changes, so only a running one is read again. */
function readRows(context: ToolContext, rows: StopRows): Promise<StopRows> {
  return context.ownerDb.run(async (tx: Db) => {
    const jobs = new ChatJobsRepository(tx);
    const currentJobs: Array<ChatJob> = [];
    const subagents: Array<SubagentState> = [];

    for (const row of rows.jobs) {
      currentJobs.push(
        row.state !== 'running'
          ? row
          : ((await jobs.findById(context.chatId, context.userId, row.id)) ??
              row),
      );
    }

    for (const row of rows.subagents) {
      const [current] = isStopping(row)
        ? await new SubagentsRepository(tx).list(
            context.chatId,
            context.userId,
            row.chatId,
          )
        : [];

      // A later Run of the subagent is not the one this call stopped.
      subagents.push(current?.run.id === row.run.id ? current : row);
    }

    return { jobs: currentJobs, subagents };
  });
}

const isStopping = (row: SubagentState): boolean =>
  !isTerminalRunStatus(row.run.status) && !isOwnersWork(row);

const isPending = ({ jobs, subagents }: StopRows): boolean =>
  jobs.some((row) => row.state === 'running') || subagents.some(isStopping);

/**
 * Send each committed stop request through its Machine connection, then wait
 * for the persisted rows to settle under one shared deadline.
 */
async function awaitSettlement(
  context: ToolContext,
  rows: StopRows,
  deadline: number,
): Promise<StopRows> {
  const registry = context.bashJobs;
  const remaining = () => Math.max(0, deadline - performance.now());
  const timer = new AbortController();

  // Machine failures leave the committed stop request for the next attachment;
  // a connected registry sends Stop and the daemon reconciles its result.
  await Promise.race([
    Promise.all(
      rows.jobs.flatMap((row) =>
        row.state === 'running'
          ? [registry?.recheckJob(row) ?? Promise.resolve()]
          : [],
      ),
    ),
    delay(remaining(), undefined, { signal: timer.signal }),
  ])
    .catch(() => undefined)
    .finally(() => timer.abort());

  let current = await readRows(context, rows);

  while (isPending(current) && remaining() > 0) {
    await delay(Math.min(STOP_POLL_MS, remaining()));
    current = await readRows(context, current);
  }

  return current;
}

function stopOutput({ jobs, subagents }: StopRows): ToolResult {
  return {
    status: 'success',
    jobs: jobs.map((row) => ({
      job: formatJobLocator(row.kind, row.seq),
      state: row.state,
      ...(row.stoppedBy !== null && { stopped_by: row.stoppedBy }),
    })),
    ...(subagents.length > 0 && {
      subagents: subagents.map((row) => ({
        subagent: formatChatLocator(row.chatId),
        state: isTerminalRunStatus(row.run.status) ? row.run.status : 'running',
        ...(isOwnersWork(row) && { owner_at_work: true }),
      })),
    }),
  };
}

export const stopTool: Tool<StopInput> = hostCapabilityTool({
  id: 'stop',
  classification: 'execute_code',
  description: loadPackagedToolDescription('stop'),
  inputSchema: z.strictObject({
    jobs: z.array(z.string().min(1)).min(1).max(16),
  }),
  execute: async (context, input): Promise<ToolResult> => {
    const locators = parseLocators(input.jobs);

    if (locators === undefined)
      return {
        status: 'error',
        type: 'invalid_input',
        message:
          'Each entry of jobs must be a job locator such as job://bash-4, or ' +
          'the locator of a subagent such as chat://<uuid>.',
      };
    context.abortSignal?.throwIfAborted();

    // Without a host Machine of this process the tool fails closed before any
    // read: only that Machine's jobs can be running in this process.
    if (locators.jobs.length > 0 && context.localMachine === undefined)
      return {
        status: 'error',
        type: 'executor_unavailable',
        message:
          'No local Machine is configured: set machines.local to the Machine ' +
          'this process hosts before a job can be stopped in process.',
      };

    if (locators.subagentIds.length > 0 && context.cancelRun === undefined)
      return {
        status: 'error',
        type: 'executor_unavailable',
        message: 'This process cannot stop a subagent.',
      };

    const rows = await recordRequests(context, locators);

    if (rows === undefined) return NOT_FOUND;
    // The wait starts after the requests commit and bounds the whole call.
    const deadline = performance.now() + STOP_WAIT_MS;

    return stopOutput(await awaitSettlement(context, rows, deadline));
  },
});

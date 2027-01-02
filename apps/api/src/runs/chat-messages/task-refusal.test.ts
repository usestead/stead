import { taskRefusal } from './task-refusal';

describe('the refusals of a task call', () => {
  it.each([
    [
      'nested',
      'unsupported_operation',
      'This Chat is a subagent, and a subagent cannot create one. Do the work here.',
    ],
    ['no_run', 'executor_unavailable', 'This Run cannot create a subagent.'],
    [
      'archived',
      'conflict',
      'This Chat is archived, so it cannot create a subagent. The owner must first unarchive it.',
    ],
    [
      'cannot_start',
      'unavailable',
      'A subagent cannot start a Run with the current settings. Do the work here, and tell the owner.',
    ],
    [
      'not_created',
      'execution_failed',
      'The subagent was not created, and nothing changed. It is safe to try this call again.',
    ],
  ] as const)('%s', (reason, type, message) => {
    expect(taskRefusal(reason)).toEqual({ status: 'error', type, message });
  });

  it.each([
    [
      'live_limit',
      'This Chat already has 8 subagents at work, which is the limit. Wait for a result before you create another one, or do the work here.',
    ],
    [
      'limit_reached',
      'The limit of 8 Chat-to-Chat messages for this chain of work is reached. Do not try this call again. Finish your reply and state where the work stands.',
    ],
  ] as const)('%s names the limit', (reason, message) => {
    expect(taskRefusal(reason, 8)).toEqual({
      status: 'error',
      type: 'rate_limited',
      message,
    });
  });
});

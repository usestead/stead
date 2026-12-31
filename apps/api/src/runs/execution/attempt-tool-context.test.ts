import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { asDouble } from '../../testing/support';
import type { Db, TenantRunner } from '../../db/tenant-db.service';
import type {
  ExecuteAttemptInput,
  PreparedAttemptExecution,
} from '../run-execution.service';
import type { AttemptState } from './attempt-state';
import {
  buildToolContext,
  type ToolContextServices,
} from './attempt-tool-context';

function setup(origin: ExecuteAttemptInput['origin']) {
  const writeChatMessage =
    vi.fn<NonNullable<ToolContextServices['writeChatMessage']>>();

  const attachMonitor =
    vi.fn<NonNullable<ToolContextServices['attachMonitor']>>();

  const openedAs: Array<string> = [];

  const tenantDb: TenantRunner = {
    runAs: (userId, fn) => {
      openedAs.push(userId);

      return fn(asDouble<Db>({}));
    },
  };

  const services = asDouble<ToolContextServices>({
    tenantDb,
    writeChatMessage,
    attachMonitor,
    instanceConfig: { config: BUILT_IN_DEFAULTS },
    attemptSkillCatalogs: {
      skillCatalogFor: () => undefined,
      entrySkillCatalog: () => Promise.resolve(undefined),
    },
    systemReads: { artifactReadContext: () => ({}) },
  });

  const workspaceRoot = { current: () => undefined };

  const context = buildToolContext(services, {
    attempt: asDouble<ExecuteAttemptInput>({
      attemptId: 'attempt-1',
      nativeDeliverySequence: 1,
      origin,
      selector: 'model',
      input: { runId: 'run-1', userId: 'owner-a', chatId: 'chat-1' },
    }),
    execution: asDouble<PreparedAttemptExecution>({
      workspace: {},
      workspaceRoot,
      workspaceMcpListing: {},
      skillSelection: new Set<string>(),
      media: { retainedMedia: [] },
      effectivePermissionMode: 'default',
    }),
    state: asDouble<AttemptState>({}),
  });

  return { context, openedAs, writeChatMessage, attachMonitor };
}

describe('buildToolContext owner binding', () => {
  it('opens every tool transaction as the Run owner and exposes no free-id runner', async () => {
    const { context, openedAs, writeChatMessage } = setup('owner');

    await context.ownerDb.run(() => Promise.resolve('read'));

    expect(openedAs).toEqual(['owner-a']);
    expect(context.userId).toBe('owner-a');
    expect('tenantDb' in context).toBe(false);
    // The port that `write` on a Chat locator needs.
    expect(context.writeChatMessage).toBe(writeChatMessage);
  });

  it.each(['owner', 'agent'] as const)(
    'lets a Run of the origin %s watch and write to a Chat',
    (origin) => {
      const { context, writeChatMessage, attachMonitor } = setup(origin);
      expect(context.writeChatMessage).toBe(writeChatMessage);
      expect(context.attachMonitor).toBe(attachMonitor);
    },
  );

  it('gives a scheduled Run no way to a Run of another origin', async () => {
    const { context, writeChatMessage, attachMonitor } = setup('schedule');

    expect(
      await context.writeChatMessage?.(context, {
        path: 'chat://3c1f9a2e-8b4d-4e6a-9f10-2d7c5b8e1a43',
        content: 'Do it',
      }),
    ).toEqual({
      status: 'error',
      type: 'not_allowed',
      message:
        'A Run that a schedule started cannot write to another Chat. Give the result in your reply.',
    });
    expect(
      await context.attachMonitor?.(context, { path: 'job://bash-1' }),
    ).toEqual({ status: 'error', type: 'not_allowed' });
    expect(writeChatMessage).not.toHaveBeenCalled();
    expect(attachMonitor).not.toHaveBeenCalled();
  });
});

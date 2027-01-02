import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { NotFoundException } from '@nestjs/common';

import { type Chat } from '../../db/schema';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { MachineConnector } from '../../machines/machine-connector.service';
import { machineFilesConnector } from '../../testing/machine-files-peer';
import {
  createProtocolPeer,
  type ProtocolPeerOptions,
} from '../../testing/machine-protocol-peer';
import {
  compileToolPermissionMap,
  type ToolPermissionMap,
} from '../../tools/permissions';
import { SkillMentionsService } from './skill-mentions.service';

const OWNER = 'owner-1';
const CHAT_ID = '0b6f5499-dde4-43cf-89fe-037998a0fe64';
const MACHINE = 'devl';

const ALLOW_ENTRY: ToolPermissionMap = { enter_workspace: { allow: true } };

let base = '';
let operator = '';
let workspace = '';
let connectors: Array<MachineConnector> = [];

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'skill-mentions-')));
  operator = join(base, 'operator');
  workspace = join(base, 'workspace');
  mkdirSync(operator);
  mkdirSync(workspace);
  connectors = [];
});

afterEach(() => {
  vi.restoreAllMocks();

  for (const connector of connectors) connector.onModuleDestroy();
  rmSync(base, { recursive: true, force: true });
});

function writeSkill(
  source: string,
  name: string,
  description: string,
  extra = '',
): void {
  const document = join(source, name, 'SKILL.md');
  mkdirSync(dirname(document), { recursive: true });
  writeFileSync(
    document,
    `---\nname: ${name}\ndescription: ${description}\n${extra}---\n# ${name}\n`,
  );
}

function chatAt(
  workspaceRoot: string | null,
  workspaceExecutorId: string | null = MACHINE,
): Chat {
  return {
    workspacePin: null,
    id: CHAT_ID,
    ownerUserId: OWNER,
    title: null,
    visibility: 'private',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    archivedAt: null,
    modelSelection: null,
    projectId: null,
    skillCatalogBaseline: null,
    skillCatalogRebakedFrom: null,
    skillCatalogTold: null,
    workspaceRoot,
    workspaceExecutorId,
    workspaceGeneration: 1,
    artifactSeq: 0,
    mcpLoginNotices: {},
    queuePausedAt: null,
    workspaceTold: null,
    workspaceToldFrom: null,
    workspaceToldAvailable: null,
    workspaceDetachReason: null,
  };
}

/** A Machine that serves the real files below `roots`. */
function filesMachine(roots: ReadonlyArray<string> = [base]) {
  const connector = machineFilesConnector({ name: MACHINE, roots });
  connectors.push(connector);

  return connector;
}

/** A Machine behind an SSH destination, and one no process here can reach. */
function remoteMachine(options: ProtocolPeerOptions): MachineConnector {
  const connector = new MachineConnector({
    hubVersion: 'test-hub',
    bindIdentity: () => Promise.resolve('match'),
    machines: {
      ssh: { knownHostsFile: '/dev/null' },
      hosts: { [MACHINE]: { destination: 'devl.example' }, elsewhere: {} },
    },
    transportFactory: createProtocolPeer(options).factory,
  });

  connectors.push(connector);

  return connector;
}

type Setup = {
  readonly chat?: Chat | null;
  readonly connector?: Pick<
    MachineConnector,
    'enabled' | 'isConfigured' | 'request'
  >;
  readonly allowed?: ReadonlyArray<string>;
  readonly permissions?: ToolPermissionMap;
};

function serviceFor(setup: Setup = {}) {
  const chat =
    setup.chat === undefined
      ? chatAt(`machine://devl${workspace}`)
      : setup.chat;

  const getChatById = vi.fn((_id: string, _owner: string) =>
    Promise.resolve(chat ?? undefined),
  );

  const service = new SkillMentionsService(
    { getChatById },
    {
      config: {
        ...BUILT_IN_DEFAULTS,
        skills: { directories: [operator] },
        tools: {
          ...BUILT_IN_DEFAULTS.tools,
          allowed: setup.allowed ?? ['read', 'enter_workspace'],
        },
      },
    },
    compileToolPermissionMap(setup.permissions ?? ALLOW_ENTRY, 'test-policy'),
    setup.connector ?? filesMachine(),
  );

  return { service, getChatById };
}

const OPERATOR_LIST = [
  { name: 'pdf', description: 'Operator PDF', origin: 'operator' },
];

describe('SkillMentionsService', () => {
  it('composes the operator and the Workspace sources by name', async () => {
    writeSkill(operator, 'pdf', 'Operator PDF');
    writeSkill(operator, 'review', 'Operator review');
    writeSkill(join(workspace, '.agents/skills'), 'deploy', 'Deploy it');
    writeSkill(join(workspace, '.claude/skills'), 'review', 'Claude review');
    writeSkill(join(workspace, '.stead/skills'), 'review', 'Stead review');
    const { service, getChatById } = serviceFor();

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
      items: [
        { name: 'deploy', description: 'Deploy it', origin: 'workspace' },
        { name: 'pdf', description: 'Operator PDF', origin: 'operator' },
        { name: 'review', description: 'Stead review', origin: 'workspace' },
      ],
      complete: true,
    });
    expect(getChatById).toHaveBeenCalledWith(CHAT_ID, OWNER);
  });

  it('lists what a mention selects, and nothing else', async () => {
    writeSkill(operator, 'broken', 'Hidden by the Workspace');
    writeSkill(operator, '5', 'A quantity in a message');
    writeSkill(
      operator,
      'manual',
      'By hand',
      'disable-model-invocation: true\n',
    );
    mkdirSync(join(workspace, '.agents/skills/broken'), { recursive: true });
    writeFileSync(join(workspace, '.agents/skills/broken/SKILL.md'), 'none');
    const { service } = serviceFor();

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
      items: [{ name: 'manual', description: 'By hand', origin: 'operator' }],
      complete: true,
    });
  });

  it('lists the operator skills without a Chat', async () => {
    writeSkill(operator, 'pdf', 'Operator PDF');
    const { service, getChatById } = serviceFor();

    await expect(service.list(OWNER, undefined)).resolves.toEqual({
      items: OPERATOR_LIST,
      complete: true,
    });
    expect(getChatById).not.toHaveBeenCalled();
  });

  it('refuses an unknown Chat before every other check', async () => {
    const connector = filesMachine();
    const { service } = serviceFor({ chat: null, connector, allowed: [] });

    await expect(service.list(OWNER, CHAT_ID)).rejects.toThrow(
      new NotFoundException(`Chat ${CHAT_ID} not found`),
    );
    expect(connector.peer.sessions).toHaveLength(0);
  });

  it('lists nothing without `read`, and asks no Machine', async () => {
    writeSkill(operator, 'pdf', 'Operator PDF');
    const connector = filesMachine();
    const { service } = serviceFor({ connector, allowed: ['enter_workspace'] });

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
      items: [],
      complete: true,
    });
    expect(connector.peer.sessions).toHaveLength(0);
  });
});

describe('SkillMentionsService without a Workspace a Run would keep', () => {
  const root = () => `machine://devl${workspace}`;

  it.each<[string, () => Setup]>([
    ['no bound root', () => ({ chat: chatAt(null) })],
    ['no Machine in the binding', () => ({ chat: chatAt(root(), null) })],
    [
      'a Machine the operator removed',
      () => ({ chat: chatAt('machine://gone/srv', 'gone') }),
    ],
    [
      'a root on another Machine than the binding',
      () => ({ chat: chatAt(`machine://other${workspace}`) }),
    ],
    ['`enter_workspace` not offered', () => ({ allowed: ['read'] })],
    ['no rule that allows the root', () => ({ permissions: {} })],
    [
      'a reject of the path in its bare spelling',
      () => ({
        permissions: {
          enter_workspace: {
            allow: true,
            reject: [{ field: 'path', regex: '^/.*/workspace$' }],
          },
        },
      }),
    ],
  ])(
    'lists the operator skills for %s, and asks no Machine',
    async (_, setup) => {
      writeSkill(operator, 'pdf', 'Operator PDF');
      writeSkill(join(workspace, '.agents/skills'), 'deploy', 'Deploy it');
      const connector = filesMachine();
      const { service } = serviceFor({ connector, ...setup() });

      await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
        items: OPERATOR_LIST,
        complete: true,
      });
      expect(connector.peer.sessions).toHaveLength(0);
    },
  );

  it('asks nothing when Machines are off', async () => {
    writeSkill(operator, 'pdf', 'Operator PDF');
    const request = vi.fn(() => Promise.resolve(null));

    const { service } = serviceFor({
      connector: { enabled: () => false, isConfigured: () => true, request },
    });

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
      items: OPERATOR_LIST,
      complete: true,
    });
    expect(request).not.toHaveBeenCalled();
  });

  it.each<[string, () => void, () => ReadonlyArray<string>]>([
    ['is gone', () => rmSync(workspace, { recursive: true }), () => [base]],
    [
      'moved behind a link',
      () => {
        renameSync(workspace, join(base, 'moved'));
        symlinkSync(join(base, 'moved'), workspace);
      },
      () => [base],
    ],
    ['is not registered any more', () => undefined, () => [operator]],
  ])('reads no source when the root %s', async (_, change, roots) => {
    writeSkill(operator, 'pdf', 'Operator PDF');
    writeSkill(join(workspace, '.agents/skills'), 'deploy', 'Deploy it');
    change();
    const connector = filesMachine(roots());
    const { service } = serviceFor({ connector });

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
      items: OPERATOR_LIST,
      complete: true,
    });
    expect(connector.peer.sessions).toHaveLength(1);
    expect(connector.peer.sessions[0]?.requests).not.toContain('fs.list');
  });

  it('reads no source of a root stored as a bare path, as a Run does', async () => {
    writeSkill(operator, 'pdf', 'Operator PDF');
    writeSkill(join(workspace, '.agents/skills'), 'deploy', 'Deploy it');
    const { service } = serviceFor({ chat: chatAt(workspace) });

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
      items: OPERATOR_LIST,
      complete: true,
    });
  });
});

describe('SkillMentionsService with a source it could not read', () => {
  beforeEach(() => {
    writeSkill(operator, 'pdf', 'Operator PDF');
  });

  it.each<[string, () => Setup]>([
    [
      'this process cannot reach the Machine',
      () => ({
        chat: chatAt('machine://elsewhere/srv/app', 'elsewhere'),
        connector: remoteMachine({}),
      }),
    ],
    [
      'the Machine is offline',
      () => ({
        connector: remoteMachine({ openFailure: () => 'connection refused' }),
      }),
    ],
    [
      'the daemon has another protocol version',
      () => ({ connector: remoteMachine({ helloProtocolVersion: 1 }) }),
    ],
  ])('says so when %s', async (_, setup) => {
    const { service } = serviceFor(setup());

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
      items: OPERATOR_LIST,
      complete: false,
    });
  });

  it('reads no source after the root check got no answer', async () => {
    const connector = remoteMachine({
      openFailure: () => 'connection refused',
    });

    const request = vi.spyOn(connector, 'request');
    const { service } = serviceFor({ connector });
    await service.list(OWNER, CHAT_ID);
    expect(request).toHaveBeenCalledOnce();
  });

  it('includes the connect in the deadline', async () => {
    const deadline = new AbortController();

    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal);

    const { service } = serviceFor({
      connector: remoteMachine({ silentHello: true }),
    });

    const listed = service.list(OWNER, CHAT_ID);
    await vi.waitFor(() => expect(timeout).toHaveBeenCalledWith(10_000));
    deadline.abort();

    await expect(listed).resolves.toEqual({
      items: OPERATOR_LIST,
      complete: false,
    });
  });

  it('keeps the sources that were read before the deadline', async () => {
    writeSkill(join(workspace, '.claude/skills'), 'one', 'First');
    writeSkill(join(workspace, '.agents/skills'), 'two', 'Second');
    writeSkill(join(workspace, '.stead/skills'), 'three', 'Third');
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    const machine = filesMachine();
    const late = Promise.withResolvers<never>();

    const { service } = serviceFor({
      connector: {
        enabled: () => true,
        isConfigured: () => true,
        request: (name, method, params, options) => {
          if (!JSON.stringify(params).includes('.stead/skills'))
            return machine.request(name, method, params, options);
          deadline.abort();

          return late.promise;
        },
      },
    });

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual({
      items: [
        { name: 'one', description: 'First', origin: 'workspace' },
        ...OPERATOR_LIST,
        { name: 'two', description: 'Second', origin: 'workspace' },
      ],
      complete: false,
    });

    // The late failure of the dropped request reaches nobody.
    late.reject(new Error('too late'));
    await new Promise((resolve) => setImmediate(resolve));
  });

  it('lists nothing when the operator catalog is unavailable, as in a Run', async () => {
    writeSkill(join(workspace, '.agents/skills'), 'deploy', 'Deploy it');
    rmSync(operator, { recursive: true });
    const { service } = serviceFor();
    const empty = { items: [], complete: false };

    await expect(service.list(OWNER, CHAT_ID)).resolves.toEqual(empty);
    await expect(service.list(OWNER, undefined)).resolves.toEqual(empty);
  });
});

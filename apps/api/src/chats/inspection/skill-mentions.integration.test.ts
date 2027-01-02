/**
 * `GET /api/v1/skills/mentions` over real HTTP, real PostgreSQL with FORCE RLS,
 * and the real Machine daemon (openspec `agent-skills`): the composition of a
 * Run, the checks of a Run, owner isolation, and no path in the answer.
 */
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { type IncomingMessage, Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import postgres, { type Sql } from 'postgres';
import request from 'supertest';

import { AppModule } from '../../app.module';
import { configureApp } from '../../app.setup';
import { InstanceConfigService } from '../../instance-config/instance-config.service';
import { type SteadConfig } from '../../instance-config/stead-config';
import { BUILT_IN_DEFAULTS } from '../../instance-config/stead-config-defaults';
import { MachineConnector } from '../../machines/machine-connector.service';
import { createLocalChildTransportFactory } from '../../machines/transport/local-child-transport';
import { ModelsService } from '../../models/models.service';
import { CanonicalSearchCoverageService } from '../../search/canonical-search-activation.service';
import { startLocalDaemon, type LocalDaemon } from '../../testing/local-daemon';
import { DEFAULT_LOCAL_MACHINE_NAME } from '../../testing/local-machine';
import {
  FakeModelsService,
  cookieOf,
  expectRegisteredUserId,
} from '../../testing/support';
import { TEST_PASSWORD } from '../../testing/test-password';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const MACHINE = DEFAULT_LOCAL_MACHINE_NAME;

type HttpServer = Server<typeof IncomingMessage, typeof ServerResponse>;

type Owner = { readonly cookie: string; readonly userId: string };

const base = realpathSync(mkdtempSync(join(tmpdir(), 'skill-mentions-http-')));
const operator = join(base, 'operator');

type Settings = { config: SteadConfig };

/** Read live by the service, so one test can take a tool out of the offer. */
const settings: Settings = {
  config: {
    ...BUILT_IN_DEFAULTS,
    skills: { directories: [operator] },
    machines: {
      local: MACHINE,
      default: MACHINE,
      hosts: { [MACHINE]: {} },
    },
    tools: {
      ...BUILT_IN_DEFAULTS.tools,
      allowed: ['read', 'enter_workspace'],
      permissions: {
        read: { allow: true },
        enter_workspace: {
          allow: true,
          reject: [{ field: 'path', regex: '/rejected$' }],
        },
      },
    },
  },
};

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

/** A Workspace directory with these packages in `.agents/skills`. */
function workspaceAt(
  name: string,
  packages: Readonly<Record<string, string>> = {},
): string {
  const root = join(base, name);
  mkdirSync(root);

  for (const [skill, description] of Object.entries(packages))
    writeSkill(join(root, '.agents/skills'), skill, description);

  return root;
}

/** A Machine whose daemon does not start, and one with no way to reach it. */
function unreachableConnector(): MachineConnector {
  return new MachineConnector({
    machines: { local: MACHINE, hosts: { [MACHINE]: {}, elsewhere: {} } },
    hubVersion: '0.0.0-skill-mentions-test',
    bindIdentity: () => Promise.resolve('match'),
    localTransportFactory: createLocalChildTransportFactory({
      command: '/bin/false',
    }),
  });
}

const OPERATOR_ITEMS = [
  { name: 'manual', description: 'By hand only', origin: 'operator' },
  { name: 'review', description: 'Operator review', origin: 'operator' },
];

describe('the skill mention route over HTTP', () => {
  let sql: Sql;
  let owner: Owner;
  let other: Owner;
  let daemon: LocalDaemon;
  let app: INestApplication;
  let offlineApp: INestApplication;

  async function start(connector: MachineConnector): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CanonicalSearchCoverageService)
      .useValue({ assertReady: () => Promise.resolve() })
      .overrideProvider(InstanceConfigService)
      .useValue(settings)
      .overrideProvider(MachineConnector)
      .useValue(connector)
      .overrideProvider(ModelsService)
      .useValue(new FakeModelsService())
      .compile();

    const started = moduleRef.createNestApplication();
    configureApp(started);
    await started.listen(0);

    return started;
  }

  function serverOf(started: INestApplication): HttpServer {
    const server: unknown = started.getHttpServer();

    if (!(server instanceof Server)) throw new Error('Expected a Node server');

    return server;
  }

  async function register(label: string): Promise<Owner> {
    const registered = await request(serverOf(app))
      .post('/auth/v1/register')
      .send({
        email: `skill-mentions-${label}-${crypto.randomUUID()}@test.com`,
        password: TEST_PASSWORD,
        name: `Skill mentions ${label}`,
      })
      .expect(201);

    const body: unknown = registered.body;
    expectRegisteredUserId(body);

    return { cookie: cookieOf(registered), userId: body.user.id };
  }

  /** A Chat of the first owner, bound to `root` when there is one. */
  async function chatAt(root?: string, machine = MACHINE): Promise<string> {
    const id = crypto.randomUUID();
    await request(serverOf(app))
      .post('/api/v1/chats')
      .set('Cookie', owner.cookie)
      .send({ id })
      .expect(201);

    if (root === undefined) return id;

    await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.current_user_id', ${owner.userId}, true)`;
      await tx`UPDATE chats
        SET workspace_root = ${`machine://${machine}${root}`}, workspace_executor_id = ${machine}
        WHERE id = ${id}`;
    });

    return id;
  }

  function mentions(chatId?: string, as: Owner = owner, started = app) {
    return request(serverOf(started))
      .get('/api/v1/skills/mentions')
      .query(chatId === undefined ? {} : { chatId })
      .set('Cookie', as.cookie);
  }

  beforeAll(async () => {
    writeSkill(operator, 'review', 'Operator review');
    writeSkill(
      operator,
      'manual',
      'By hand only',
      'disable-model-invocation: true\n',
    );
    daemon = startLocalDaemon({ roots: [base] });
    app = await start(daemon.connector);
    offlineApp = await start(unreachableConnector());
    sql = postgres(process.env.POSTGRES_URL!, { max: 2 });
    owner = await register('owner');
    other = await register('other');
  });

  afterAll(async () => {
    await sql?.end();
    await app?.close();
    await offlineApp?.close();
    daemon?.dispose();
    rmSync(base, { recursive: true, force: true });
  });

  it('lists the skills of the Workspace and the operator', async () => {
    const root = workspaceAt('composed', {
      deploy: 'Deploy it',
      review: 'Workspace review',
    });

    const response = await mentions(await chatAt(root)).expect(200);

    expect(response.body).toEqual({
      items: [
        { name: 'deploy', description: 'Deploy it', origin: 'workspace' },
        OPERATOR_ITEMS[0],
        {
          name: 'review',
          description: 'Workspace review',
          origin: 'workspace',
        },
      ],
      complete: true,
    });
  });

  it('hides a name whose Workspace package is broken, and shows no path', async () => {
    const root = workspaceAt('broken', { deploy: 'Deploy it' });
    const packageRoot = join(root, '.agents/skills/review');
    mkdirSync(packageRoot);
    writeFileSync(join(packageRoot, 'SKILL.md'), Buffer.from([0xff, 0xfe, 0]));

    const response = await mentions(await chatAt(root)).expect(200);

    expect(response.body).toEqual({
      items: [
        { name: 'deploy', description: 'Deploy it', origin: 'workspace' },
        OPERATOR_ITEMS[0],
      ],
      complete: true,
    });
    expect(response.text).not.toContain(base);
    expect(response.text).not.toContain('SKILL.md');
  });

  it('lists the operator skills before the first message', async () => {
    const response = await mentions().expect(200);

    expect(response.body).toEqual({ items: OPERATOR_ITEMS, complete: true });
  });

  it('lists the operator skills for a Chat without a Workspace', async () => {
    const response = await mentions(await chatAt()).expect(200);

    expect(response.body).toEqual({ items: OPERATOR_ITEMS, complete: true });
  });

  it('counts a Workspace without skill directories as complete', async () => {
    const response = await mentions(await chatAt(workspaceAt('bare'))).expect(
      200,
    );

    expect(response.body).toEqual({ items: OPERATOR_ITEMS, complete: true });
  });

  it('still answers for an archived Chat', async () => {
    const chatId = await chatAt(workspaceAt('archived', { deploy: 'Deploy' }));
    await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.current_user_id', ${owner.userId}, true)`;
      await tx`UPDATE chats SET archived_at = now() WHERE id = ${chatId}`;
    });

    const response = await mentions(chatId).expect(200);

    expect(response.body).toMatchObject({
      items: [{ name: 'deploy' }, { name: 'manual' }, { name: 'review' }],
      complete: true,
    });
  });

  it('answers 200 for an offline Machine, and says that skills are missing', async () => {
    const chatId = await chatAt(workspaceAt('offline', { deploy: 'Deploy' }));

    const response = await mentions(chatId, owner, offlineApp).expect(200);

    expect(response.body).toEqual({ items: OPERATOR_ITEMS, complete: false });
    expect(response.text).not.toContain(base);
  });

  it('says that skills are missing when this process cannot reach the Machine', async () => {
    const chatId = await chatAt('/srv/app', 'elsewhere');

    const response = await mentions(chatId, owner, offlineApp).expect(200);

    expect(response.body).toEqual({ items: OPERATOR_ITEMS, complete: false });
  });

  it('answers at the deadline with the sources that were read', async () => {
    const root = workspaceAt('slow', { deploy: 'Deploy it' });
    writeSkill(join(root, '.stead/skills'), 'late', 'Never read');
    const chatId = await chatAt(root);
    const { connector } = daemon;

    const asked = vi
      .spyOn(connector, 'request')
      .mockImplementation(async (name, method, params, options) => {
        if (JSON.stringify(params).includes('.stead/skills'))
          return new Promise(() => undefined);
        const session = await connector.machineSession(name);

        try {
          return await session.request({ method, params }, options);
        } finally {
          connector.releaseMachineSession(name, session);
        }
      });

    const startedAt = performance.now();
    const response = await mentions(chatId).expect(200);

    expect(performance.now() - startedAt).toBeLessThan(12_000);
    expect(response.body).toEqual({
      items: [
        { name: 'deploy', description: 'Deploy it', origin: 'workspace' },
        ...OPERATOR_ITEMS,
      ],
      complete: false,
    });
    asked.mockRestore();
  });

  it('answers 404 to another owner and asks no Machine', async () => {
    const chatId = await chatAt(workspaceAt('private', { secret: 'Secret' }));
    const asked = vi.spyOn(daemon.connector, 'request');

    const response = await mentions(chatId, other).expect(404);

    expect(response.body).not.toHaveProperty('items');
    expect(response.text).not.toContain('Secret');
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
  });

  it('reads no Workspace the operator rejects', async () => {
    const chatId = await chatAt(workspaceAt('rejected', { deploy: 'Deploy' }));
    const asked = vi.spyOn(daemon.connector, 'request');

    const response = await mentions(chatId).expect(200);

    expect(response.body).toEqual({ items: OPERATOR_ITEMS, complete: true });
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
  });

  it('lists the operator skills when the root is gone', async () => {
    const root = workspaceAt('gone', { deploy: 'Deploy' });
    const chatId = await chatAt(root);
    rmSync(root, { recursive: true });

    const response = await mentions(chatId).expect(200);

    expect(response.body).toEqual({ items: OPERATOR_ITEMS, complete: true });
  });

  it('lists nothing while the operator catalog is unavailable', async () => {
    const chatId = await chatAt(workspaceAt('no-operator', { deploy: 'Dep' }));
    renameSync(operator, `${operator}-away`);

    try {
      const response = await mentions(chatId).expect(200);

      expect(response.body).toEqual({ items: [], complete: false });
      expect(response.text).not.toContain(base);
    } finally {
      renameSync(`${operator}-away`, operator);
    }
  });

  it('lists nothing when `read` is not offered', async () => {
    const chatId = await chatAt(workspaceAt('no-read', { deploy: 'Deploy' }));
    const { config } = settings;
    settings.config = {
      ...config,
      tools: { ...config.tools, allowed: ['enter_workspace'] },
    };

    try {
      const response = await mentions(chatId).expect(200);

      expect(response.body).toEqual({ items: [], complete: true });
    } finally {
      settings.config = config;
    }
  });

  it('refuses a malformed Chat id and an anonymous request', async () => {
    await mentions('not-a-uuid').expect(400);
    await request(serverOf(app)).get('/api/v1/skills/mentions').expect(401);
  });

  // The route's own ceiling (30/min per IP). Last: it spends that budget.
  it('THROTTLE: rapid reads are rejected with 429', async () => {
    const statuses: Array<number> = [];

    for (let i = 0; i < 35; i += 1) statuses.push((await mentions()).status);

    expect(new Set(statuses)).toEqual(new Set([200, 429]));
  });
});

import { drizzle } from 'drizzle-orm/postgres-js';
import {
  nativeReadTool,
  nativeEditTool,
  nativeWriteTool,
} from '../tools/native-files';

import { BUILT_IN_DEFAULTS } from '../instance-config/stead-config-defaults';
import { type InstanceConfigReader } from '../instance-config/instance-config.service';
import { searchTool } from '../tools/search-tool';
import {
  KnowledgeToolCandidateResolver,
  type KnowledgeToolCandidateResolverInput,
} from './knowledge-tool-candidate-resolver';
import { bashTool } from '../tools/bash';
import { stopTool } from '../tools/stop';
import { taskTool } from '../tools/task';
import { toolRegistry, resolveAdvertisedTools } from '../tools/registry';

const OWNER_ID = 'owner-a';

function fakeDb() {
  return drizzle.mock();
}

function makeConfig(root: string | undefined): InstanceConfigReader {
  return {
    config: {
      ...BUILT_IN_DEFAULTS,
      knowledge: root === undefined ? {} : { root },
    },
  };
}

function makeInput(
  resolver: KnowledgeToolCandidateResolver,
  overrides: Partial<KnowledgeToolCandidateResolverInput> = {},
) {
  return resolver.resolve({
    tx: fakeDb(),
    ownerUserId: OWNER_ID,
    allowedToolRules: ['search'],
    ...overrides,
  });
}

describe('KnowledgeToolCandidateResolver', () => {
  afterEach(() => vi.restoreAllMocks());

  it('advertises every allowlisted native tool with no extra capability configured', async () => {
    const resolver = new KnowledgeToolCandidateResolver(makeConfig(undefined));

    expect(
      await makeInput(resolver, {
        allowedToolRules: ['read', 'edit', 'write', 'bash'],
        codeOwnedTools: [
          nativeReadTool,
          nativeEditTool,
          nativeWriteTool,
          bashTool,
        ],
      }),
    ).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: nativeReadTool,
      },
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: nativeEditTool,
      },
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: nativeWriteTool,
      },
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: bashTool,
      },
    ]);
  });

  it('advertises the same catalog on a worker that hosts the Machine and one that reaches it', async () => {
    const local = new KnowledgeToolCandidateResolver({
      config: {
        ...BUILT_IN_DEFAULTS,
        machines: {
          local: 'host-a',
          default: 'host-a',
          hosts: { 'host-a': {} },
        },
      },
    });

    const remote = new KnowledgeToolCandidateResolver({
      config: {
        ...BUILT_IN_DEFAULTS,
        machines: {
          local: 'host-b',
          default: 'devl',
          hosts: { 'host-b': {}, devl: { destination: 'box' } },
        },
      },
    });

    const catalogOf = async (resolver: KnowledgeToolCandidateResolver) =>
      (
        await makeInput(resolver, {
          allowedToolRules: ['read', 'edit', 'write', 'bash'],
          codeOwnedTools: [
            nativeReadTool,
            nativeEditTool,
            nativeWriteTool,
            bashTool,
          ],
        })
      ).map((candidate) =>
        candidate.state === 'available' ? candidate.tool.id : candidate.id,
      );

    expect(await catalogOf(local)).toEqual(await catalogOf(remote));
    expect(await catalogOf(local)).toEqual(['read', 'edit', 'write', 'bash']);
  });

  it('offers native candidates with the operator Machines configured', async () => {
    const resolver = new KnowledgeToolCandidateResolver({
      config: {
        ...BUILT_IN_DEFAULTS,
        machines: {
          local: 'host-a',
          default: 'host-a',
          hosts: { 'host-a': {} },
        },
      },
    });

    const candidates = await makeInput(resolver, {
      allowedToolRules: ['read', 'edit', 'write'],
      codeOwnedTools: [nativeReadTool, nativeEditTool, nativeWriteTool],
    });

    expect(candidates).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: nativeReadTool,
      },
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: nativeEditTool,
      },
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: nativeWriteTool,
      },
    ]);
  });

  it('offers the native tools when Machines are configured without a local executor', async () => {
    const resolver = new KnowledgeToolCandidateResolver({
      config: {
        ...BUILT_IN_DEFAULTS,
        machines: {
          ssh: { knownHostsFile: '/etc/stead/machine_known_hosts' },
          hosts: { devl: { destination: 'box' } },
        },
      },
    });

    const candidates = await makeInput(resolver, {
      allowedToolRules: ['read', 'edit', 'write', 'bash'],
      codeOwnedTools: [
        nativeReadTool,
        nativeEditTool,
        nativeWriteTool,
        bashTool,
      ],
    });

    expect(
      candidates.map((candidate) =>
        candidate.state === 'available' ? candidate.tool.id : candidate.id,
      ),
    ).toEqual(['read', 'edit', 'write', 'bash']);
  });

  it('admits bash whenever it is allowlisted', async () => {
    const resolver = new KnowledgeToolCandidateResolver(makeConfig(undefined));

    const candidates = await makeInput(resolver, {
      allowedToolRules: ['bash'],
      codeOwnedTools: [bashTool],
    });

    expect(candidates).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: bashTool,
      },
    ]);
  });

  describe('stop', () => {
    /** What the turn offers: the host gate, then the operator allowlist. */
    const advertised = async (
      overrides: Partial<InstanceConfigReader['config']>,
      allowedToolRules: Array<string>,
    ) => {
      const candidates = await makeInput(
        new KnowledgeToolCandidateResolver({
          config: { ...BUILT_IN_DEFAULTS, ...overrides },
        }),
        { allowedToolRules, codeOwnedTools: [bashTool, stopTool, taskTool] },
      );

      return resolveAdvertisedTools(
        allowedToolRules,
        candidates.flatMap((candidate) =>
          candidate.state === 'available' ? [candidate.tool] : [],
        ),
      ).map((tool) => tool.id);
    };

    it('is offered with bash and its own allowlist entry', async () => {
      expect(await advertised({}, ['bash', 'stop'])).toEqual(['bash', 'stop']);
    });

    it('is offered with task, which creates what it can also stop', async () => {
      expect(await advertised({}, ['task', 'stop'])).toEqual(['stop', 'task']);
    });

    it('needs its own allowlist entry, apart from bash', async () => {
      expect(await advertised({}, ['bash'])).toEqual(['bash']);
      expect(await advertised({}, ['stop'])).toEqual([]);
    });

    it('is not offered when neither bash nor task is allowlisted', async () => {
      expect(
        await advertised(
          {
            machines: {
              local: 'host-a',
              default: 'host-a',
              hosts: { 'host-a': {} },
            },
          },
          ['stop'],
        ),
      ).toEqual([]);
    });
  });

  it('does not recreate the retired Knowledge reader from history', async () => {
    const resolver = new KnowledgeToolCandidateResolver(makeConfig(undefined));

    const candidates = await makeInput(resolver, {
      allowedToolRules: ['search'],
      codeOwnedTools: [...toolRegistry().values()],
    });

    expect(
      candidates.some(
        (candidate) =>
          candidate.state === 'available' && candidate.tool.id === 'search',
      ),
    ).toBe(true);
    expect(
      candidates.map((candidate) =>
        candidate.state === 'available' ? candidate.tool.id : candidate.id,
      ),
    ).not.toContain('knowledge_search');
  });

  it('admits search on a Knowledge root alone', async () => {
    const resolver = new KnowledgeToolCandidateResolver(
      makeConfig('/srv/knowledge'),
    );

    expect(
      await makeInput(resolver, {
        allowedToolRules: ['search'],
        codeOwnedTools: [searchTool],
      }),
    ).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: searchTool,
      },
    ]);
  });

  it('admits search on a configured Machine alone', async () => {
    const resolver = new KnowledgeToolCandidateResolver({
      config: {
        ...BUILT_IN_DEFAULTS,
        machines: {
          local: 'host-a',
          default: 'host-a',
          hosts: { 'host-a': {} },
        },
      },
    });

    expect(
      await makeInput(resolver, {
        allowedToolRules: ['search'],
        codeOwnedTools: [searchTool],
      }),
    ).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: searchTool,
      },
    ]);
  });

  it('admits search on an operator skill source alone', async () => {
    const resolver = new KnowledgeToolCandidateResolver({
      config: {
        ...BUILT_IN_DEFAULTS,
        skills: { directories: ['/srv/skills'] },
      },
    });

    expect(
      await makeInput(resolver, {
        allowedToolRules: ['search'],
        codeOwnedTools: [searchTool],
      }),
    ).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: searchTool,
      },
    ]);
  });

  it('admits search on a configured local Machine with no other backend', async () => {
    const resolver = new KnowledgeToolCandidateResolver({
      config: {
        ...BUILT_IN_DEFAULTS,
        machines: {
          local: 'host-a',
          default: 'host-a',
          hosts: { 'host-a': {} },
        },
        skills: { directories: [] },
      },
    });

    expect(
      await makeInput(resolver, {
        allowedToolRules: ['search'],
        codeOwnedTools: [searchTool],
      }),
    ).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: searchTool,
      },
    ]);
  });

  it('admits search on a configured Machine alone', async () => {
    const resolver = new KnowledgeToolCandidateResolver({
      config: {
        ...BUILT_IN_DEFAULTS,
        machines: {
          ssh: { knownHostsFile: '/etc/stead/machine_known_hosts' },
          hosts: { devl: { destination: 'box' } },
        },
      },
    });

    expect(
      await makeInput(resolver, {
        allowedToolRules: ['search'],
        codeOwnedTools: [searchTool],
      }),
    ).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: searchTool,
      },
    ]);
  });

  it('advertises search with no other capability configured', async () => {
    const resolver = new KnowledgeToolCandidateResolver({
      config: { ...BUILT_IN_DEFAULTS, skills: { directories: [] } },
    });

    expect(
      await makeInput(resolver, {
        allowedToolRules: ['search'],
        codeOwnedTools: [searchTool],
      }),
    ).toEqual([
      {
        source: { type: 'code_owned' },
        state: 'available',
        tool: searchTool,
      },
    ]);
  });

  it('does not mutate the static registry while resolving candidates', async () => {
    const before = [...toolRegistry().entries()];

    const resolver = new KnowledgeToolCandidateResolver(
      makeConfig('/srv/knowledge'),
    );

    await makeInput(resolver, {
      allowedToolRules: ['search'],
    });

    expect([...toolRegistry().entries()]).toEqual(before);
  });
});

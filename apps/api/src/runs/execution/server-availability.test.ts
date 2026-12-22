import { createToolAvailabilityItem } from '../../chats/context-item-producers';
import type { TurnToolAvailabilityEntry } from '../../db/schema';
import {
  ownerScopedServers,
  type WorkspaceMcpServerState,
} from '../../mcp/owner-server-clients';
import type { ToolAvailabilityManifestV1 } from '../../tools/turn-tool-catalog';
import { deriveAttemptAvailabilityItem } from './attempt-staged-context';

const RUN_ID = '018f0000-0000-7000-8000-000000000001';

type Recorded = Array<TurnToolAvailabilityEntry>;

const down = (id: string, reason = 'auth'): WorkspaceMcpServerState => ({
  id,
  state: 'unavailable',
  reason,
});

const entry = (server: string, reason = 'auth') => ({
  server,
  state: 'unavailable' as const,
  reason,
});

const tools = (...ids: Array<string>): ToolAvailabilityManifestV1 => ({
  version: 1,
  entries: ids.map((id) => ({
    id,
    state: 'available',
    declarationHash: 'a'.repeat(64),
  })),
});

/** One attempt start against the record of the turn before it. */
function disclose(input: {
  servers: ReadonlyArray<WorkspaceMcpServerState>;
  toolIds?: Array<string>;
  own?: Recorded;
  before?: Recorded;
  startsEpoch?: boolean;
}) {
  const { item, entries } = deriveAttemptAvailabilityItem({
    runId: RUN_ID,
    baseline: {
      ownAvailability: input.own ?? null,
      previousDispatched:
        input.before === undefined
          ? undefined
          : { run: { turnToolAvailability: input.before } },
      startsEpoch: input.startsEpoch ?? input.before === undefined,
    },
    manifest: tools(...(input.toolIds ?? [])),
    servers: input.servers,
    afterPublication: false,
  });

  return { text: item?.data.text, entries };
}

describe('the server entry of an owner-scoped server in auth (F5)', () => {
  it('A server that needs a login is disclosed by name', () => {
    const first = disclose({ servers: [down('wiki'), down('docs')] });

    expect(first.entries).toEqual([entry('docs'), entry('wiki')]);
    expect(first.text).toContain('Some eligible tools are unavailable');
    expect(first.text).toContain(
      'Unavailable tools:\n- MCP server `docs`: "login required" (`auth`)\n- MCP server `wiki`: "login required" (`auth`)\n',
    );
    expect(first.text).not.toContain('Removed tools:');
  });

  it('says nothing again while the server stays in auth, also on a retry', () => {
    const servers = [down('docs')];

    expect(disclose({ servers, before: [entry('docs')] })).toEqual({
      text: undefined,
      entries: [entry('docs')],
    });
    expect(disclose({ servers, own: [entry('docs')] }).text).toBeUndefined();
  });

  it('names it again in a new epoch', () => {
    expect(
      disclose({
        servers: [down('docs')],
        before: [entry('docs')],
        startsEpoch: true,
      }).text,
    ).toContain('MCP server `docs`');
  });

  it('A server entry gives way to its tools', () => {
    const { text, entries } = disclose({
      servers: [{ id: 'docs', state: 'available' }],
      toolIds: ['mcp__docs__read', 'mcp__docs__search'],
      before: [entry('docs')],
    });

    expect(entries).toEqual([]);
    expect(text).toContain(
      'Added tools:\n- `mcp__docs__read`\n- `mcp__docs__search`\n',
    );
    expect(text).not.toContain('Removed tools:');
    expect(text).not.toContain('MCP server');
  });

  it('discloses another reason of a recorded server, and only of one', () => {
    const servers = [down('docs', 'source_disconnected')];
    const changed = disclose({ servers, before: [entry('docs')] });

    expect(changed.entries).toEqual([entry('docs', 'source_disconnected')]);
    expect(changed.text).toContain(
      'Unavailable tools:\n- MCP server `docs`: "server disconnected" (`source_disconnected`)',
    );
    expect(disclose({ servers, before: [] })).toEqual({
      text: undefined,
      entries: [],
    });
  });

  it('lists a server the attempt no longer offers as removed', () => {
    const { text, entries } = disclose({
      servers: [],
      before: [entry('docs')],
    });

    expect(entries).toEqual([]);
    expect(text).toContain('Removed tools:\n- MCP server `docs`\n');
    expect(text).not.toContain('Unavailable tools:');
  });

  it('holds no entry for a server with a known tool id, or for a reason outside the closed codes', () => {
    expect(
      disclose({ servers: [down('docs')], toolIds: ['mcp__docs__search'] })
        .entries,
    ).toEqual([]);
    expect(
      disclose({
        servers: [down('docs', 'https://login.example.com')],
        before: [entry('docs')],
      }).entries,
    ).toEqual([]);
  });
});

describe('a declared server and a Workspace entry of one name', () => {
  it.each([['docs'], ['DOCS']])(
    'keeps one entry of the declared server beside a refused %s, across two attempts',
    (name) => {
      const servers = ownerScopedServers(
        [down('docs')],
        [down(name, 'name_collision'), down('wiki')],
      );

      const first = disclose({
        servers,
        before: [entry('docs')],
        startsEpoch: true,
      });

      expect(first.entries).toEqual([entry('docs'), entry('wiki')]);
      expect(first.text).toContain('MCP server `docs`: "login required"');
      expect(first.text).not.toContain('Removed tools:');
      expect(disclose({ servers, before: first.entries })).toEqual({
        text: undefined,
        entries: first.entries,
      });
    },
  );
});

describe('the servers of a tool-availability payload', () => {
  const groups = {
    added: [],
    removed: [],
    unavailable: [],
    becameUnavailable: [],
    nowAvailable: [],
  };

  it.each([
    ['no change', { unavailable: [], removed: [] }],
    [
      'one server twice',
      { unavailable: [{ id: 'docs', reason: 'auth' }], removed: ['docs'] },
    ],
  ] as const)('refuses %s', (_name, servers) => {
    expect(() =>
      createToolAvailabilityItem({
        runId: RUN_ID,
        payload: { kind: 'delta', ...groups, servers },
      }),
    ).toThrow(TypeError);
  });

  it('refuses a removed server in an initial disclosure, and any other field', () => {
    expect(() =>
      createToolAvailabilityItem({
        runId: RUN_ID,
        payload: {
          kind: 'initial',
          ...groups,
          servers: { unavailable: [], removed: ['docs'] },
        },
      }),
    ).toThrow(TypeError);

    const servers = {
      unavailable: [{ id: 'docs', reason: 'auth' as const }],
      removed: [],
      url: 'https://mcp.example.com',
    };

    expect(() =>
      createToolAvailabilityItem({
        runId: RUN_ID,
        payload: { kind: 'delta', ...groups, servers },
      }),
    ).toThrow(TypeError);
  });
});

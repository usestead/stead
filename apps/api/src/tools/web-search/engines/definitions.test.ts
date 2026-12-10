import { describe, expect, it } from 'vitest';

import type {
  WebSearchEngineDefinition,
  WebSearchEngineSettingReader,
} from '../engine-point';
import { BRAVE_ENGINE } from './brave';
import { DEEPSEEK_ENGINE } from './deepseek';
import { DUCKDUCKGO_ENGINE } from './duckduckgo';
import { EXA_MCP_ENGINE } from './exa/mcp';
import { EXA_ENGINE } from './exa/rest';
import { MODEL_HOSTED_ENGINE } from './model-hosted/engine';
import { PARALLEL_MCP_ENGINE } from './parallel/mcp';
import { PARALLEL_ENGINE } from './parallel/rest';
import { PERPLEXITY_ENGINE } from './perplexity';
import { SEARXNG_ENGINE } from './searxng';
import { YANDEX_ENGINE } from './yandex/engine';

type Settings = Readonly<Record<string, string | undefined>>;

/** A reader over literal settings that records which setting each method
 *  read; a model setting names a model whose wire `wires` gives. */
function reader(settings: Settings, wires: Settings = {}) {
  const calls: Array<string> = [];

  const value = (method: string, setting: string) => {
    calls.push(`${method}:${setting}`);

    return settings[setting];
  };

  const fail = (setting: string, message: string): never => {
    throw new Error(`${setting}: ${message}`);
  };

  const required = (method: string, setting: string) =>
    value(method, setting) ?? fail(setting, 'missing');

  return {
    calls,
    read: {
      secret: (setting) => required('secret', setting),
      optionalSecret: (setting) => value('optionalSecret', setting),
      string: (setting) => required('string', setting),
      optionalString: (setting) => value('optionalString', setting),
      literal: (setting, allowed) => {
        const literal = value('literal', setting);

        return allowed.find((candidate) => candidate === literal);
      },
      model: (setting) => {
        const id = required('model', setting);

        return { id, ...(wires[id] !== undefined && { wire: wires[id] }) };
      },
      fail,
    } satisfies WebSearchEngineSettingReader,
  };
}

/** The declared facts of a definition, without its functions. */
function facts(definition: WebSearchEngineDefinition) {
  const { type, limits, recency, objective, answers, mapsSiteToDomainFilter } =
    definition;

  return { type, limits, recency, objective, answers, mapsSiteToDomainFilter };
}

const RANKING = 'objective used for ranking';

describe('built-in web search engine definitions', () => {
  it.each([
    [
      BRAVE_ENGINE,
      {
        type: 'brave',
        limits: { query: { codePoints: 600, words: 75 }, results: 20 },
        recency: 'recency applied as a freshness filter',
        objective: undefined,
        answers: false,
        mapsSiteToDomainFilter: false,
      },
    ],
    [
      DEEPSEEK_ENGINE,
      {
        type: 'deepseek',
        limits: { query: { codePoints: 128 }, results: 50 },
        recency:
          'recency applied by adding a date filter to the query, dropped with a note when the query is near its limit',
        objective: 'objective used for ranking, first 128 characters',
        answers: false,
        mapsSiteToDomainFilter: false,
      },
    ],
    [
      DUCKDUCKGO_ENGINE,
      {
        type: 'duckduckgo',
        limits: {},
        recency: 'recency applied as a date filter',
        objective: undefined,
        answers: false,
        mapsSiteToDomainFilter: false,
      },
    ],
    [
      EXA_ENGINE,
      {
        type: 'exa',
        limits: { results: 25 },
        recency: 'recency applied as a start date',
        objective: RANKING,
        answers: false,
        mapsSiteToDomainFilter: true,
      },
    ],
    [
      EXA_MCP_ENGINE,
      {
        type: 'exa-mcp',
        limits: {},
        recency: 'recency ignored with a note',
        objective: RANKING,
        answers: false,
        mapsSiteToDomainFilter: false,
      },
    ],
    [
      MODEL_HOSTED_ENGINE,
      {
        type: 'model-hosted',
        limits: {},
        recency: 'recency stated in the hosted request',
        objective: 'objective stated in the hosted request as a goal',
        answers: true,
        mapsSiteToDomainFilter: true,
      },
    ],
    [
      PARALLEL_ENGINE,
      {
        type: 'parallel',
        limits: { query: { codePoints: 200 }, results: 20 },
        recency: 'recency applied as a start date',
        objective: RANKING,
        answers: false,
        mapsSiteToDomainFilter: true,
      },
    ],
    [
      PARALLEL_MCP_ENGINE,
      {
        type: 'parallel-mcp',
        limits: { query: { codePoints: 200 } },
        recency: 'recency ignored with a note',
        objective: RANKING,
        answers: false,
        mapsSiteToDomainFilter: false,
      },
    ],
    [
      PERPLEXITY_ENGINE,
      {
        type: 'perplexity',
        limits: { results: 20 },
        recency: 'recency applied as a date filter',
        objective: undefined,
        answers: false,
        mapsSiteToDomainFilter: true,
      },
    ],
    [
      SEARXNG_ENGINE,
      {
        type: 'searxng',
        limits: {},
        recency: 'recency applied, with a week sent as a month',
        objective: undefined,
        answers: false,
        mapsSiteToDomainFilter: false,
      },
    ],
    [
      YANDEX_ENGINE,
      {
        type: 'yandex',
        limits: { query: { codePoints: 400, words: 40 }, results: 100 },
        recency:
          'recency mapped, with a week sent as two weeks and a year not applied',
        objective: undefined,
        answers: false,
        mapsSiteToDomainFilter: false,
      },
    ],
  ])('declares the facts of $1.type', (definition, expected) => {
    expect(facts(definition)).toEqual(expected);
  });

  it.each([BRAVE_ENGINE, DEEPSEEK_ENGINE, EXA_ENGINE, PERPLEXITY_ENGINE])(
    'resolves the $type key as a credential',
    (definition) => {
      const { read, calls } = reader({ key: 'k' });

      expect(definition.resolve(read)).toEqual({ key: 'k' });
      expect(calls).toEqual(['secret:key']);
    },
  );

  it.each([DUCKDUCKGO_ENGINE, PARALLEL_MCP_ENGINE])(
    'resolves no setting for $type',
    (definition) => {
      const { read, calls } = reader({ key: 'k' });

      expect(definition.resolve(read)).toEqual({});
      expect(calls).toEqual([]);
    },
  );

  it('resolves an optional Exa MCP key as a credential', () => {
    const { read, calls } = reader({});

    expect(EXA_MCP_ENGINE.resolve(read)).toEqual({ key: undefined });
    expect(calls).toEqual(['optionalSecret:key']);
  });

  it('resolves a Parallel mode, fast unless the entry sets one', () => {
    const named = reader({ key: 'k', mode: 'turbo' });
    const unset = reader({ key: 'k' });

    expect(PARALLEL_ENGINE.resolve(named.read)).toEqual({
      key: 'k',
      mode: 'turbo',
    });
    expect(named.calls).toEqual(['secret:key', 'literal:mode']);
    expect(PARALLEL_ENGINE.resolve(unset.read)).toEqual({
      key: 'k',
      mode: 'fast',
    });
  });

  it('accepts every Parallel mode', () => {
    for (const mode of ['turbo', 'fast', 'basic', 'advanced']) {
      expect(PARALLEL_ENGINE.resolve(reader({ key: 'k', mode }).read)).toEqual({
        key: 'k',
        mode,
      });
    }
  });

  it('resolves a Yandex key, search type, and folder id that is not a credential', () => {
    const { read, calls } = reader({
      key: 'k',
      searchType: 'com',
      folderId: 'folder',
    });

    expect(YANDEX_ENGINE.resolve(read)).toEqual({
      key: 'k',
      searchType: 'com',
      folderId: 'folder',
    });
    expect(calls).toEqual([
      'secret:key',
      'literal:searchType',
      'optionalString:folderId',
    ]);
  });

  it('accepts every Yandex search type and refuses an entry without one', () => {
    for (const searchType of ['ru', 'tr', 'com', 'kk', 'be', 'uz']) {
      expect(
        YANDEX_ENGINE.resolve(reader({ key: 'k', searchType }).read),
      ).toMatchObject({ searchType });
    }

    expect(() => YANDEX_ENGINE.resolve(reader({ key: 'k' }).read)).toThrow(
      'searchType: must be one of ru, tr, com, kk, be, uz',
    );
  });

  it.each(['openai-responses', 'openai-codex', 'anthropic-messages'])(
    'resolves a hosted model on the %s wire',
    (wire) => {
      const { read, calls } = reader({ model: 'm' }, { m: wire });

      expect(MODEL_HOSTED_ENGINE.resolve(read)).toEqual({ model: 'm', wire });
      expect(calls).toEqual(['model:model']);
    },
  );

  it('refuses a hosted model on another wire or on none', () => {
    expect(() =>
      MODEL_HOSTED_ENGINE.resolve(
        reader({ model: 'm' }, { m: 'openai-completions' }).read,
      ),
    ).toThrow('model: unsupported model wire "openai-completions"');
    expect(() =>
      MODEL_HOSTED_ENGINE.resolve(reader({ model: 'm' }).read),
    ).toThrow('model: unsupported model wire "unknown"');
  });

  it.each(['http://search.test', 'https://search.test/base/'])(
    'resolves the SearXNG base URL %s',
    (baseUrl) => {
      const { read, calls } = reader({ baseUrl });

      expect(SEARXNG_ENGINE.resolve(read)).toEqual({ baseUrl });
      expect(calls).toEqual(['string:baseUrl']);
    },
  );

  it.each([
    'not a url',
    'ftp://search.test',
    'https://user@search.test',
    'https://:secret@search.test',
    'https://search.test/?q=1',
    'https://search.test/#top',
  ])('refuses the SearXNG base URL %s', (baseUrl) => {
    expect(() => SEARXNG_ENGINE.resolve(reader({ baseUrl }).read)).toThrow(
      'baseUrl: must be an absolute http or https URL without userinfo, query, or fragment',
    );
  });
});

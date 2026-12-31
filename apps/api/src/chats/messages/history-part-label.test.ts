import { isRecord, type UnknownRecord } from '@workspace/runtime-safety';

import {
  TOOL_BODY_INLINE_BYTES,
  TOOL_PREVIEW_BYTES,
  toHistoryParts,
} from './history-part-label';

const LONG = 'x'.repeat(5000);

function toolPart(tool: string, body: UnknownRecord): UnknownRecord {
  return {
    type: `tool-${tool}`,
    toolCallId: 'call-1',
    state: 'output-available',
    intent: 'Checking files',
    classification: 'execute_code',
    ...body,
  };
}

/** The history form of one part. */
function label(part: UnknownRecord): UnknownRecord {
  const [result] = toHistoryParts([part]);

  if (!isRecord(result)) throw new Error('Expected one part');

  return result;
}

function previewBytes(part: UnknownRecord): number {
  const { input, output, errorText } = part;

  return Buffer.byteLength(JSON.stringify({ input, output, errorText }));
}

describe('toHistoryParts', () => {
  it('returns a small call, a text, and a reasoning part by identity', () => {
    const parts = [
      toolPart('read', { input: { path: 'a.md' }, output: 'short' }),
      { type: 'text', text: LONG },
      { type: 'reasoning', text: LONG },
      'malformed',
    ];

    expect(toHistoryParts(parts)).toBe(parts);
  });

  it('keeps a body of exactly the inline limit and defers one byte more', () => {
    const overhead = Buffer.byteLength(JSON.stringify({ output: '' }));
    const fits = 'x'.repeat(TOOL_BODY_INLINE_BYTES - overhead);

    expect(label(toolPart('read', { output: fits }))).toEqual(
      toolPart('read', { output: fits }),
    );
    expect(label(toolPart('read', { output: `${fits}x` }))).toEqual(
      toolPart('read', { output: 'x'.repeat(200), bodyDeferred: true }),
    );
  });

  it('keeps every other field of a large call', () => {
    const part = toolPart('bash', {
      input: { command: 'pnpm test' },
      output: {
        status: 'success',
        exitCode: 1,
        cut: false,
        note: null,
        stdout: LONG,
        display: { thumbnail: LONG },
        lines: [LONG],
      },
      permission: { decision: 'allow' },
    });

    expect(label(part)).toEqual(
      toolPart('bash', {
        input: { command: 'pnpm test' },
        output: {
          status: 'success',
          exitCode: 1,
          cut: false,
          note: null,
          stdout: 'x'.repeat(200),
        },
        permission: { decision: 'allow' },
        bodyDeferred: true,
      }),
    );
    // The stored part is not the response: replay still reads it in full.
    expect(part['output']).toHaveProperty('stdout', LONG);
  });

  it('keeps the path of an edit and the shape of its input', () => {
    const part = toolPart('edit', {
      input: { path: 'src/a.ts', edits: [{ oldText: LONG, newText: LONG }] },
      output: 'ok',
    });

    expect(label(part)).toEqual(
      toolPart('edit', {
        input: {
          path: 'src/a.ts',
          edits: [{ oldText: 'x'.repeat(200), newText: 'x'.repeat(200) }],
        },
        output: 'ok',
        bodyDeferred: true,
      }),
    );
  });

  it('cuts an array to eight items and an error to its first characters', () => {
    const part = toolPart('wait', {
      state: 'output-error',
      input: { jobs: Array.from({ length: 9 }, (_, index) => `job-${index}`) },
      errorText: LONG,
    });

    expect(label(part)).toEqual(
      toolPart('wait', {
        state: 'output-error',
        input: {
          jobs: Array.from({ length: 8 }, (_, index) => `job-${index}`),
        },
        errorText: 'x'.repeat(200),
        bodyDeferred: true,
      }),
    );
  });

  it('never cuts a surrogate pair in half', () => {
    const text = `${'x'.repeat(199)}😀${LONG}`;

    expect(label(toolPart('read', { output: text }))).toHaveProperty(
      'output',
      'x'.repeat(199),
    );
  });

  it('omits an output that has no preview form', () => {
    const result = label(toolPart('mcp__a__b', { output: [LONG] }));

    // Strict: an absent preview is no member at all, not an undefined one.
    expect(result).toStrictEqual(toolPart('mcp__a__b', { bodyDeferred: true }));
    expect(
      label(toolPart('mcp__a__b', { input: { path: 'a' }, output: LONG })),
    ).toStrictEqual(
      toolPart('mcp__a__b', {
        input: { path: 'a' },
        output: 'x'.repeat(200),
        bodyDeferred: true,
      }),
    );
  });

  it('leaves a part without a string type alone', () => {
    const parts = [{ type: 7, input: LONG }, { input: LONG }];

    expect(toHistoryParts(parts)).toBe(parts);
  });

  it('keeps previews of exactly the limit and reduces one byte more', () => {
    // 20 strings of 200 characters and one that fills the rest of the limit.
    const inputOf = (rest: number) => ({
      nested: { rest: 'y'.repeat(rest) },
      ...Object.fromEntries(
        Array.from({ length: 19 }, (_, at) => [`k${at}`, 'x'.repeat(200)]),
      ),
    });

    const rest =
      TOOL_PREVIEW_BYTES -
      Buffer.byteLength(JSON.stringify({ input: inputOf(0) }));

    expect(rest).toBeGreaterThan(0);
    expect(rest).toBeLessThan(200);
    expect(label(toolPart('mcp__a__b', { input: inputOf(rest) }))).toEqual(
      toolPart('mcp__a__b', { input: inputOf(rest), bodyDeferred: true }),
    );
    expect(
      label(toolPart('mcp__a__b', { input: inputOf(rest + 1) })),
    ).not.toHaveProperty('input.nested');
  });

  it('drops an input that is one large array', () => {
    const input = Array.from({ length: 8 }, () =>
      Array.from({ length: 8 }, () => LONG),
    );

    expect(
      label(toolPart('mcp__a__b', { input, output: { exitCode: 1 } })),
    ).toStrictEqual(
      toolPart('mcp__a__b', { output: { exitCode: 1 }, bodyDeferred: true }),
    );
  });

  it('drops a large environment before the command and the exit code', () => {
    const env = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [
        `NAME_${index}`,
        'v'.repeat(99),
      ]),
    );

    const part = toolPart('bash', {
      input: { command: 'pnpm test', env },
      output: { status: 'success', exitCode: 1, stdout: LONG, stderr: '' },
    });

    expect(label(part)).toEqual(
      toolPart('bash', {
        input: { command: 'pnpm test' },
        output: {
          status: 'success',
          exitCode: 1,
          stdout: 'x'.repeat(200),
          stderr: '',
        },
        bodyDeferred: true,
      }),
    );
  });

  it('drops output strings, then the input, before the exit code', () => {
    const manyStrings = Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [`key_${index}`, LONG]),
    );

    expect(
      label(
        toolPart('bash', {
          input: { command: 'pnpm test' },
          output: { exitCode: 1, ...manyStrings },
        }),
      ),
    ).toEqual(
      toolPart('bash', {
        input: { command: 'pnpm test' },
        output: { exitCode: 1 },
        bodyDeferred: true,
      }),
    );
    expect(
      label(toolPart('bash', { input: manyStrings, output: { exitCode: 1 } })),
    ).toEqual(
      toolPart('bash', { output: { exitCode: 1 }, bodyDeferred: true }),
    );
  });

  it('drops an output of too many numbers last', () => {
    const numbers = Object.fromEntries(
      Array.from({ length: 2000 }, (_, index) => [`key_${index}`, index]),
    );

    expect(label(toolPart('mcp__a__b', { output: numbers }))).toEqual(
      toolPart('mcp__a__b', { bodyDeferred: true }),
    );
  });

  it('omits only the text of a context item', () => {
    const item = {
      type: 'data-context',
      data: {
        v: 1,
        producer: 'instructions',
        form: 'snapshot',
        runId: 'run-1',
        text: LONG,
        payload: { files: ['AGENTS.md'] },
      },
    };

    expect(toHistoryParts([item])).toEqual([
      {
        type: 'data-context',
        data: {
          v: 1,
          producer: 'instructions',
          form: 'snapshot',
          runId: 'run-1',
          payload: { files: ['AGENTS.md'] },
        },
      },
    ]);
    expect(item.data.text).toBe(LONG);
  });

  it('returns a context item without text by identity', () => {
    const parts = [
      { type: 'data-context', data: { producer: 'temporal' } },
      { type: 'data-context' },
    ];

    expect(toHistoryParts(parts)).toBe(parts);
  });

  it('bounds the previews of any body and never changes the stored part', () => {
    const random = seededRandom(20_261_231);

    for (let round = 0; round < 300; round += 1) {
      const part = toolPart('mcp__any__tool', {
        input: randomJson(random, 0),
        output: randomJson(random, 0),
        ...(random() < 0.3 && { errorText: randomText(random) }),
      });

      const before = JSON.stringify(part);
      const result = label(part);

      expect(JSON.stringify(part)).toBe(before);

      if (result === part) {
        expect(previewBytes(part)).toBeLessThanOrEqual(TOOL_BODY_INLINE_BYTES);
      } else {
        expect(result).toHaveProperty('bodyDeferred', true);
        expect(previewBytes(result)).toBeLessThanOrEqual(TOOL_PREVIEW_BYTES);
      }
    }
  });
});

/** A small deterministic generator (mulberry32), so a failure repeats. */
function seededRandom(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function randomText(random: () => number): string {
  const unit = ['x', '\u0000', '"', '😀', 'é'][Math.floor(random() * 5)] ?? 'x';

  return unit.repeat(Math.floor(random() * 1500));
}

type Json =
  | string
  | number
  | boolean
  | null
  | Array<Json>
  | { [key: string]: Json };

function randomJson(random: () => number, depth: number): Json {
  const kind = Math.floor(random() * (depth > 3 ? 4 : 6));

  if (kind === 0) return randomText(random);

  if (kind === 1) return random() * 1e6;

  if (kind === 2) return random() < 0.5;

  if (kind === 3) return null;
  const length = Math.floor(random() * 30);

  if (kind === 4) {
    return Array.from({ length }, () => randomJson(random, depth + 1));
  }

  return Object.fromEntries(
    Array.from({ length }, (_, index) => [
      `key_${index}`,
      randomJson(random, depth + 1),
    ]),
  );
}

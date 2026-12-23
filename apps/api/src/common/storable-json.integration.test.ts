/**
 * Postgres is the oracle for `storableJson`: a generated document either
 * parses as `jsonb` as it is, or parses only after the replacement.
 */
import postgres from 'postgres';

import { storableJson } from './storable-json';

if (!process.env['TEST_DATABASE_URL']) {
  throw new Error(
    'storable-json.integration.test.ts requires TEST_DATABASE_URL; run it with `pnpm --filter api test:integration`.',
  );
}

const ALPHABET = [
  'a',
  '"',
  '\\',
  String.raw`\u0000`,
  '\u0000',
  '\u0001',
  '\uD83D',
  '\uDE00',
  '\u{1F600}',
  '\uFFFD',
  '\uFFFF',
];

/** Every string of up to three alphabet members, as a key and as a value. */
function generatedDocuments() {
  const pairs = ALPHABET.flatMap((a) => ALPHABET.map((b) => a + b));
  const triples = pairs.flatMap((a) => ALPHABET.map((b) => a + b));

  return ['', ...ALPHABET, ...pairs, ...triples].map((text) => ({
    [text]: [text, { nested: text }],
  }));
}

describe('storableJson against Postgres', () => {
  const sql = postgres(process.env['TEST_DATABASE_URL']!, { max: 1 });

  afterAll(() => sql.end());

  async function accepted(documents: ReadonlyArray<object>) {
    const texts = documents.map((document) => JSON.stringify(document));

    const rows = await sql<Array<{ valid: boolean }>>`
      SELECT pg_input_is_valid(document, 'jsonb') AS valid
      FROM unnest(${texts}::text[]) WITH ORDINALITY AS input(document, position)
      ORDER BY position`;

    return rows.map(({ valid }) => valid);
  }

  it('makes every document storable and changes only the refused ones', async () => {
    const documents = generatedDocuments();
    const before = await accepted(documents);
    const after = await accepted(documents.map(storableJson));

    expect(before).toContain(false);
    expect(after).not.toContain(false);
    expect(
      documents.map(
        (document) =>
          JSON.stringify(storableJson(document)) === JSON.stringify(document),
      ),
    ).toEqual(before);
  });
});

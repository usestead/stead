/**
 * Source test for the two system-lane exceptions (add-owner-mcp-oauth N4,
 * T13): only the rotate command reaches the re-key marker, only the purge
 * reaches the purge marker, and each is set transaction-local.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '..');

const LANE = 'credential-store/storage/credential-lane.ts';
const REPOSITORY = 'credential-store/storage/stored-credential.repository.ts';
const OPERATIONS = 'credential-store/operations/credential-operations.ts';

function productionFiles(): ReadonlyArray<{ file: string; text: string }> {
  return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter(
      (file) =>
        file.endsWith('.ts') &&
        !file.endsWith('.test.ts') &&
        !file.startsWith('testing/') &&
        !file.startsWith('db/migrations/'),
    )
    .map((file) => ({
      file: file.split(path.sep).join('/'),
      text: readFileSync(path.join(SRC, file), 'utf8'),
    }));
}

function filesMatching(pattern: RegExp): ReadonlyArray<string> {
  return productionFiles()
    .filter(({ text }) => pattern.test(text))
    .map(({ file }) => file);
}

describe('credential markers', () => {
  it.each(['app.credential_rekey', 'app.credential_purge'])(
    'only the lane module sets %s, and it sets it transaction-local',
    (marker) => {
      expect(
        filesMatching(
          new RegExp(
            `set_config\\(\\s*'${marker.replace('.', String.raw`\.`)}'`,
          ),
        ),
      ).toEqual([LANE]);

      const lane = readFileSync(path.join(SRC, LANE), 'utf8');

      const settings = lane.match(
        new RegExp(
          `set_config\\('${marker.replace('.', String.raw`\.`)}'[^)]*\\)`,
          'g',
        ),
      );

      expect(settings).toEqual([`set_config('${marker}', '1', true)`]);
    },
  );

  it('only the rotate command opens the rotation lane', () => {
    expect(
      filesMatching(/'rotation'|listRowsForRotation\(|\.reencrypt\(/),
    ).toEqual([LANE, OPERATIONS, REPOSITORY].sort());
  });

  it('only the purge command calls the purge', () => {
    expect(filesMatching(/purgeKeyIds\(/)).toEqual(
      [LANE, OPERATIONS, REPOSITORY].sort(),
    );

    const operations = readFileSync(path.join(SRC, OPERATIONS), 'utf8');

    expect(operations.match(/purgeKeyIds\(/g)).toHaveLength(1);
  });
});

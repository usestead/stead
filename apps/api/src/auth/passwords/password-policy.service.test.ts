import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TEST_PASSWORD } from '../../testing/test-password';
import {
  addDigest,
  createBloomFilter,
  hasDigest as hasDigestIn,
  parseBloomFilter,
  passwordDigest,
} from './bloom-filter';
import {
  loadBreachedPasswordList,
  PasswordPolicyService,
} from './password-policy.service';

const account = { email: 'ada@example.com', name: 'Ada' };
const BREACHED_SAMPLES = ['1qaz2wsx3edc4rfv', 'passwordpassword'];

describe('PasswordPolicyService with the bundled list', () => {
  const service = new PasswordPolicyService();

  it('throws before initialization instead of accepting passwords', () => {
    expect(() => service.check(TEST_PASSWORD, account)).toThrow('not loaded');
  });

  it('rejects confirmed breached samples and accepts the fixture password', () => {
    service.onModuleInit();

    for (const sample of BREACHED_SAMPLES) {
      expect(service.check(sample, account)).toBe('breached');
    }

    expect(service.check(TEST_PASSWORD, account)).toBeNull();
  });
});

describe('loadBreachedPasswordList', () => {
  const directory = mkdtempSync(join(tmpdir(), 'breached-list-'));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  const filter = createBloomFilter({
    bitCount: 1024,
    hashCount: 10,
    entryCount: 1,
    snapshotDate: '2026-12-06',
  });

  addDigest(filter, passwordDigest(BREACHED_SAMPLES[0]));
  const bytes = readFileSync(join(__dirname, 'breached-passwords.bloom'));

  function sha256(file: Buffer): string {
    return createHash('sha256').update(file).digest('hex');
  }

  function write(name: string, file: Buffer): string {
    const path = join(directory, name);
    writeFileSync(path, file);

    return path;
  }

  it('loads a file that matches its digest', () => {
    const path = write('ok.bloom', bytes);

    expect(loadBreachedPasswordList(path, sha256(bytes))).toMatchObject({
      bitCount: 14_377_588,
      hashCount: 10,
    });
  });

  it('names the list when the file is missing', () => {
    expect(() =>
      loadBreachedPasswordList(join(directory, 'absent.bloom'), sha256(bytes)),
    ).toThrow(/Breached-password list .*absent\.bloom.*ENOENT/);
  });

  it('names the list when the file is truncated', () => {
    const path = write('truncated.bloom', bytes.subarray(0, bytes.length - 1));

    expect(() => loadBreachedPasswordList(path, sha256(bytes))).toThrow(
      /Breached-password list .*digest does not match/,
    );
  });

  it('names the list when one byte is altered', () => {
    const altered = Buffer.from(bytes);
    altered[altered.length - 1] ^= 1;
    const path = write('altered.bloom', altered);

    expect(() => loadBreachedPasswordList(path, sha256(bytes))).toThrow(
      /Breached-password list .*digest does not match/,
    );
  });

  it('rejects a file with a matching digest but a broken header', () => {
    const truncated = bytes.subarray(0, bytes.length - 1);
    const path = write('short-with-digest.bloom', truncated);

    expect(() => loadBreachedPasswordList(path, sha256(truncated))).toThrow(
      /Breached-password list .*length does not match/,
    );

    const wrongMagic = Buffer.from(bytes);
    wrongMagic.write('NOTALIST', 0, 'ascii');

    expect(() =>
      loadBreachedPasswordList(
        write('magic.bloom', wrongMagic),
        sha256(wrongMagic),
      ),
    ).toThrow(/magic does not match/);
  });
});

describe('parseBloomFilter bounds', () => {
  const bytes = readFileSync(join(__dirname, 'breached-passwords.bloom'));

  it('rejects a bit count above 2^31', () => {
    const file = Buffer.from(bytes);
    file.writeUInt32BE(2 ** 31 + 1, 12);

    expect(() => parseBloomFilter(file)).toThrow('out of range');
  });

  it('rejects a hash count above 64', () => {
    const file = Buffer.from(bytes);
    file.writeUInt32BE(65, 16);

    expect(() => parseBloomFilter(file)).toThrow('out of range');
  });
});

describe('Bloom filter false-positive rate', () => {
  it('stays near the 0.1% target at the shipped bits-per-entry ratio', () => {
    const entries = 50_000;
    const probes = 30_000;

    const filter = createBloomFilter({
      bitCount: Math.ceil((entries * 14_377_588) / 1_000_000),
      hashCount: 10,
      entryCount: entries,
      snapshotDate: '2026-12-06',
    });

    for (let i = 0; i < entries; i += 1) {
      addDigest(filter, passwordDigest(`corpus entry ${i}`));
    }

    const hits = Array.from({ length: probes }, (_, i) =>
      passwordDigest(`unlisted probe ${i}`),
    ).filter((digest) => hasDigestIn(filter, digest)).length;

    expect(hits / probes).toBeLessThan(0.0025);
  });
});

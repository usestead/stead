import { TEST_PASSWORD } from '../../testing/test-password';
import {
  addDigest,
  type BloomFilter,
  createBloomFilter,
  passwordDigest,
} from './bloom-filter';
import {
  checkPasswordRules,
  type PasswordAccount,
  passwordRejection,
} from './password-rules';

const BREACHED = '1qaz2wsx3edc4rfv';

function listOf(...passwords: Array<string>): BloomFilter {
  const filter = createBloomFilter({
    bitCount: 4096,
    hashCount: 10,
    entryCount: passwords.length,
    snapshotDate: '2026-12-06',
  });

  for (const password of passwords) {
    addDigest(filter, passwordDigest(password));
  }

  return filter;
}

const account: PasswordAccount = { email: 'ada@example.com', name: null };
const list = listOf(BREACHED, 'passwordpassword', 'short-breach');

function check(password: string, who = account, breached = list) {
  return checkPasswordRules(password, who, breached);
}

describe('checkPasswordRules length', () => {
  it('counts code points for the minimum', () => {
    expect(check('a'.repeat(14))).toBe('too_short');
    expect(check('a'.repeat(15))).toBeNull();
    expect(check('😀'.repeat(14))).toBe('too_short');
    expect(check('😀'.repeat(15))).toBeNull();
  });

  it('counts UTF-8 bytes for the maximum', () => {
    expect(check('é'.repeat(36))).toBeNull();
    expect(check('é'.repeat(36) + 'a')).toBe('too_long');
    expect(check('é'.repeat(40))).toBe('too_long');
    expect(check('a'.repeat(72))).toBeNull();
    expect(check('a'.repeat(73))).toBe('too_long');
  });

  it('requires no character classes', () => {
    expect(check('lowercase letters only here')).toBeNull();
  });

  it('accepts the shared fixture password', () => {
    expect(check(TEST_PASSWORD)).toBeNull();
  });
});

describe('checkPasswordRules breached list', () => {
  it('rejects a listed password of at least 15 code points', () => {
    expect(check(BREACHED)).toBe('breached');
    expect(check('passwordpassword')).toBe('breached');
  });

  it('accepts a password that is not listed', () => {
    expect(check(`${BREACHED}-x`)).toBeNull();
  });
});

describe('checkPasswordRules rule order', () => {
  it('reports too short before breached', () => {
    expect(check('short-breach')).toBe('too_short');
  });

  it('reports too long before breached', () => {
    const long = 'é'.repeat(40);

    expect(check(long, account, listOf(long))).toBe('too_long');
  });

  it('reports breached before a context word', () => {
    expect(
      check(BREACHED, { email: '1qaz2wsx3edc@example.com', name: null }),
    ).toBe('breached');
  });
});

describe('checkPasswordRules context words', () => {
  const fifteen = '-------------';

  it('rejects the email local part ignoring case', () => {
    expect(
      check(`Leon0399${fifteen}`, {
        email: 'leon0399@example.com',
        name: null,
      }),
    ).toBe('context_word');
  });

  it('ignores parts under 4 code points', () => {
    expect(
      check(`al${fifteen}`, { email: 'al.turing@example.com', name: null }),
    ).toBeNull();
    expect(
      check(`TURING${fifteen}`, { email: 'al.turing@example.com', name: null }),
    ).toBe('context_word');
  });

  it('splits at spaces, dots, hyphens, underscores, and plus signs', () => {
    const who = { email: 'one_two+tags-more.last@example.com', name: null };

    for (const word of ['tags', 'more', 'last']) {
      expect(check(`${word}${fifteen}`, who)).toBe('context_word');
    }

    expect(check(`one${fifteen}`, who)).toBeNull();
  });

  it('uses only the local part and the service name without a name', () => {
    expect(check(`example${fifteen}`)).toBeNull();
    expect(check(`${fifteen}STEAD${fifteen}`)).toBe('context_word');
    expect(check('STEAD-2026-lemon-trees')).toBe('context_word');
    expect(check('lemon-trees-stead')).toBe('context_word');
  });

  it('accepts the service name inside a longer word', () => {
    for (const word of [
      'we-chose-this-instead-2718x',
      'homestead-lemon-trees',
      'steadfast-lemon-tree',
    ]) {
      expect(check(word)).toBeNull();
    }
  });

  it('rejects a word of the stored account name', () => {
    expect(
      check(`${fifteen}lovelace`, {
        email: 'ada@example.com',
        name: 'Ada Lovelace',
      }),
    ).toBe('context_word');
  });

  it('matches inside a longer password', () => {
    expect(
      check(`xx-${fifteen}-ADA-LOVELACE-xx`, {
        email: 'ada@example.com',
        name: 'Ada Lovelace',
      }),
    ).toBe('context_word');
  });

  it('treats an email without an at sign as a local part', () => {
    expect(check(`longname${fifteen}`, { email: 'longname', name: null })).toBe(
      'context_word',
    );
  });
});

describe('passwordRejection', () => {
  it('builds the documented envelope without an error field', () => {
    const rejection = passwordRejection('breached');

    expect(rejection.getStatus()).toBe(400);
    expect(rejection.getResponse()).toEqual({
      statusCode: 400,
      message:
        'This password is common or appears in known data breaches. Choose another.',
      code: 'password_breached',
    });
  });
});

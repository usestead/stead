import { parseCredentialKeys } from '../credential-keys';
import { assertKeysCoverStore } from './credential-key-check';

function captureError(action: () => void): Error {
  try {
    action();
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error(`expected Error, got ${String(error)}`, { cause: error });
  }

  throw new Error('expected action to throw');
}

describe('assertKeysCoverStore', () => {
  it('allows an empty store without configured keys', () => {
    expect(() =>
      assertKeysCoverStore([], parseCredentialKeys([])),
    ).not.toThrow();
  });

  it('requires a key ring when stored rows use credentials', () => {
    const error = captureError(() =>
      assertKeysCoverStore(['legacy-id'], parseCredentialKeys([])),
    );

    expect(error.name).toBe('Error');
    expect(error.message).toBe(
      'credentialStore.keys: required because the store holds Credentials',
    );
  });

  it('names the unavailable key id', () => {
    const ring = parseCredentialKeys([Buffer.alloc(32, 1).toString('base64')]);

    const error = captureError(() =>
      assertKeysCoverStore([ring.primary?.id ?? '', 'missing-id'], ring),
    );

    expect(error.name).toBe('Error');
    expect(error.message).toBe(
      'stored Credential key id missing-id has no configured key in credentialStore.keys',
    );
  });

  it('accepts rows when every referenced key id is configured', () => {
    const values = [
      Buffer.alloc(32, 1).toString('base64'),
      Buffer.alloc(32, 2).toString('base64'),
    ];

    const ring = parseCredentialKeys(values);

    expect(() =>
      assertKeysCoverStore(
        [
          ring.primary?.id ?? '',
          parseCredentialKeys([values[1] ?? '']).primary?.id ?? '',
        ],
        ring,
      ),
    ).not.toThrow();
  });
});

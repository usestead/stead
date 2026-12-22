import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';

import type {
  StoredCredentialKind,
  StoredCredentialService,
} from '../../db/schema';
import type { McpTokenEndpointAuthMethod } from '../../instance-config/stead-config';
import type { CredentialKeyRing } from '../credential-keys';

export const PAYLOAD_FORMAT = 1;

export type PayloadBinding = {
  readonly id: string;
  readonly ownerUserId: string | null;
  readonly name: string | null;
  readonly service: StoredCredentialService;
  readonly kind: StoredCredentialKind;
  /** Bound for MCP rows only. */
  readonly resource?: string | null;
  readonly issuer?: string | null;
};

export type SealedPayload = {
  readonly keyId: string;
  readonly payloadFormat: number;
  readonly payload: Buffer;
};

export class CredentialDecryptError extends Error {
  constructor(
    readonly reason:
      | 'unknown_key_id'
      | 'unsupported_format'
      | 'authentication_failed',
  ) {
    super(`credential payload could not be decrypted (${reason})`);
    this.name = 'CredentialDecryptError';
  }
}

function associatedData(
  binding: PayloadBinding,
  payloadFormat: number,
): Buffer {
  const fields = [
    payloadFormat,
    binding.id,
    binding.ownerUserId ?? '',
    binding.name ?? '',
    binding.service,
    binding.kind,
  ];

  // Appended for MCP rows only, so the bytes of every other service stay
  // as they were and a grant moved to another resource or issuer fails.
  if (binding.service === 'mcp') {
    fields.push(binding.resource ?? '', binding.issuer ?? '');
  }

  return Buffer.from(JSON.stringify(fields), 'utf8');
}

const staticKeySecretSchema = z.object({ key: z.string().min(1) }).strict();

const codexLoginSecretSchema = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    idToken: z.string().min(1),
    accountId: z.string().min(1),
  })
  .strict();

const tokenEndpointAuthMethodSchema: z.ZodType<McpTokenEndpointAuthMethod> =
  z.enum(['none', 'client_secret_basic', 'client_secret_post']);

/** A grant keeps the exact strings; its row keeps the canonical resource and the exact issuer. */
const mcpGrantSecretSchema = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1).optional(),
    tokenType: z.string().min(1),
    scope: z.string().min(1).optional(),
    /** The scope of a `403 insufficient_scope` challenge: the next login asks for it. */
    challengeScope: z.string().min(1).optional(),
    resource: z.string().min(1),
    issuer: z.string().min(1),
    tokenEndpoint: z.string().min(1),
    clientId: z.string().min(1),
    tokenEndpointAuthMethod: tokenEndpointAuthMethodSchema,
  })
  .strict();

const mcpClientSecretSchema = z
  .object({
    clientId: z.string().min(1),
    clientSecret: z.string().min(1).optional(),
    redirectUri: z.string().min(1),
    tokenEndpointAuthMethod: tokenEndpointAuthMethodSchema,
  })
  .strict();

/** The header of an owner-declared server; its row binds the origin as `resource`. */
const mcpHeaderSecretSchema = z
  .object({ name: z.string().min(1), value: z.string().min(1) })
  .strict();

export type StaticKeySecret = z.infer<typeof staticKeySecretSchema>;

export type McpHeaderSecret = z.infer<typeof mcpHeaderSecretSchema>;

export type McpGrantSecret = z.infer<typeof mcpGrantSecretSchema>;

export type McpClientSecret = z.infer<typeof mcpClientSecretSchema>;

/** Whether a grant meets the contract that a stored grant must meet to be read again. */
export function isStorableMcpGrant(secret: McpGrantSecret): boolean {
  return mcpGrantSecretSchema.safeParse(secret).success;
}

export type CodexLoginSecret = z.infer<typeof codexLoginSecretSchema>;

export type StoredSecret =
  | StaticKeySecret
  | CodexLoginSecret
  | McpGrantSecret
  | McpClientSecret
  | McpHeaderSecret;

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

function encrypt(
  ring: CredentialKeyRing,
  aad: Buffer,
  plaintext: string,
): SealedPayload {
  const key = ring.primary;

  if (key === null)
    throw new Error('no credential encryption key is configured');

  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key.material, nonce);
  cipher.setAAD(aad);

  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(plaintext, 'utf8')),
    cipher.final(),
  ]);

  const payload = Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]);

  return { keyId: key.id, payloadFormat: PAYLOAD_FORMAT, payload };
}

export function sealPayload(
  ring: CredentialKeyRing,
  binding: PayloadBinding,
  secret: StoredSecret,
): SealedPayload {
  return encrypt(
    ring,
    associatedData(binding, PAYLOAD_FORMAT),
    JSON.stringify(secret),
  );
}

/** The row fields a sealed PKCE verifier of an owner login is bound to. */
export type LoginVerifierBinding = {
  readonly loginId: string;
  readonly ownerUserId: string;
};

function loginVerifierData(binding: LoginVerifierBinding): Buffer {
  return Buffer.from(
    JSON.stringify([
      PAYLOAD_FORMAT,
      'mcp_oauth_login',
      binding.loginId,
      binding.ownerUserId,
    ]),
    'utf8',
  );
}

/** Seals the PKCE verifier of an owner login under the first Credential key. */
export function sealLoginVerifier(
  ring: CredentialKeyRing,
  binding: LoginVerifierBinding,
  verifier: string,
): SealedPayload {
  return encrypt(ring, loginVerifierData(binding), verifier);
}

/** Opens a sealed verifier; a row moved to another login or owner fails. */
export function openLoginVerifier(
  ring: CredentialKeyRing,
  binding: LoginVerifierBinding,
  sealed: SealedPayload,
): string {
  return decrypt(ring, loginVerifierData(binding), sealed);
}

function decryptPayload(
  ring: CredentialKeyRing,
  binding: PayloadBinding,
  sealed: SealedPayload,
): string {
  return decrypt(ring, associatedData(binding, sealed.payloadFormat), sealed);
}

function decrypt(
  ring: CredentialKeyRing,
  aad: Buffer,
  sealed: SealedPayload,
): string {
  if (sealed.payloadFormat !== PAYLOAD_FORMAT) {
    throw new CredentialDecryptError('unsupported_format');
  }

  const key = ring.byId.get(sealed.keyId);

  if (key === undefined) throw new CredentialDecryptError('unknown_key_id');

  if (sealed.payload.length < NONCE_BYTES + TAG_BYTES) {
    throw new CredentialDecryptError('authentication_failed');
  }

  const nonce = sealed.payload.subarray(0, NONCE_BYTES);
  const tag = sealed.payload.subarray(sealed.payload.length - TAG_BYTES);

  const ciphertext = sealed.payload.subarray(
    NONCE_BYTES,
    sealed.payload.length - TAG_BYTES,
  );

  try {
    const decipher = createDecipheriv('aes-256-gcm', key.material, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new CredentialDecryptError('authentication_failed');
  }
}

function openSecret<T extends z.ZodType>(
  ring: CredentialKeyRing,
  binding: PayloadBinding,
  sealed: SealedPayload,
  options: {
    readonly expectedService: StoredCredentialService;
    readonly expectedKind: StoredCredentialKind;
    readonly schema: T;
  },
): z.infer<T> {
  if (
    binding.service !== options.expectedService ||
    binding.kind !== options.expectedKind
  ) {
    throw new CredentialDecryptError('unsupported_format');
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(decryptPayload(ring, binding, sealed));
  } catch (error) {
    if (error instanceof CredentialDecryptError) throw error;

    throw new CredentialDecryptError('authentication_failed');
  }

  const result = options.schema.safeParse(parsed);

  if (!result.success)
    throw new CredentialDecryptError('authentication_failed');

  return result.data;
}

export function openStaticKey(
  ring: CredentialKeyRing,
  binding: PayloadBinding,
  sealed: SealedPayload,
): StaticKeySecret {
  return openSecret(ring, binding, sealed, {
    expectedService: 'static',
    expectedKind: 'api_key',
    schema: staticKeySecretSchema,
  });
}

export function openCodexLogin(
  ring: CredentialKeyRing,
  binding: PayloadBinding,
  sealed: SealedPayload,
): CodexLoginSecret {
  return openSecret(ring, binding, sealed, {
    expectedService: 'openai-codex',
    expectedKind: 'oauth',
    schema: codexLoginSecretSchema,
  });
}

export function openMcpGrant(
  ring: CredentialKeyRing,
  binding: PayloadBinding,
  sealed: SealedPayload,
): McpGrantSecret {
  return openSecret(ring, binding, sealed, {
    expectedService: 'mcp',
    expectedKind: 'oauth',
    schema: mcpGrantSecretSchema,
  });
}

export function openMcpClient(
  ring: CredentialKeyRing,
  binding: PayloadBinding,
  sealed: SealedPayload,
): McpClientSecret {
  return openSecret(ring, binding, sealed, {
    expectedService: 'mcp',
    expectedKind: 'oauth_client',
    schema: mcpClientSecretSchema,
  });
}

export function openMcpHeader(
  ring: CredentialKeyRing,
  binding: PayloadBinding,
  sealed: SealedPayload,
): McpHeaderSecret {
  return openSecret(ring, binding, sealed, {
    expectedService: 'mcp',
    expectedKind: 'header',
    schema: mcpHeaderSecretSchema,
  });
}

import { z } from 'zod';

import { McpOAuthError } from './oauth-failure';

/** The callback URL limit of D6, applied to the decoded value. */
export const CALLBACK_LIMIT_BYTES = 8192;

const completionSchema = z.strictObject({
  code: z.string().min(1),
  state: z.string().min(1),
  iss: z.string().min(1).optional(),
  /** The issuer segment of the callback path; absent on the bare callback. */
  segment: z
    .string()
    .regex(/^[\w-]{43}$/u)
    .optional(),
});

export type CompletionValue = z.infer<typeof completionSchema>;

/**
 * Decodes what the callback page shows: base64url, no padding, of the JSON
 * text `{"code","state","iss"?,"segment"?}`. Refuses an oversized value, a repeated
 * `iss`, and anything that is not that shape. The failure carries no text of
 * the value.
 */
export function decodeCompletionValue(value: string): CompletionValue {
  const text = value.trim();

  if (!/^[A-Za-z0-9_-]+$/.test(text))
    throw new McpOAuthError('callback_invalid');

  const json = Buffer.from(text, 'base64url');

  if (json.byteLength > CALLBACK_LIMIT_BYTES) {
    throw new McpOAuthError('callback_too_large');
  }

  const source = json.toString('utf8');

  // JSON.parse keeps the last of two equal keys, so count them in the text.
  if ((source.match(/"iss"\s*:/g) ?? []).length > 1) {
    throw new McpOAuthError('duplicate_iss');
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(source);
  } catch {
    throw new McpOAuthError('callback_invalid');
  }

  const result = completionSchema.safeParse(parsed);

  if (!result.success) throw new McpOAuthError('callback_invalid');

  return result.data;
}

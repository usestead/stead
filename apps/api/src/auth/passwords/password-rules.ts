import { BadRequestException } from '@nestjs/common';
import type { PasswordRuleFailure } from '../../db/schema';
import { type BloomFilter, hasDigest, passwordDigest } from './bloom-filter';

export type { PasswordRuleFailure };

export const MIN_PASSWORD_CODE_POINTS = 15;
// bcrypt hashes only the first 72 bytes, so a longer password would be silently truncated.

export const MAX_PASSWORD_BYTES = 72;
const MIN_ACCOUNT_WORD_CODE_POINTS = 4;

// The service name counts only as a whole token, so `instead` stays valid.
const SERVICE_NAME = /(^|[^a-z])stead([^a-z]|$)/i;

export const PASSWORD_REJECTION_MESSAGES: Record<PasswordRuleFailure, string> =
  {
    too_short: `Use at least ${MIN_PASSWORD_CODE_POINTS} characters.`,
    too_long: `Use at most ${MAX_PASSWORD_BYTES} bytes.`,
    breached:
      'This password is common or appears in known data breaches. Choose another.',
    context_word:
      "Don't use your name, email, or the service name in your password.",
  };

export type PasswordAccount = { email: string; name: string | null };

/** The first failed rule, in the order too short, too long, breached, context word. */
export function checkPasswordRules(
  password: string,
  account: PasswordAccount,
  breached: BloomFilter,
): PasswordRuleFailure | null {
  if (Array.from(password).length < MIN_PASSWORD_CODE_POINTS) {
    return 'too_short';
  }

  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    return 'too_long';
  }

  if (hasDigest(breached, passwordDigest(password))) {
    return 'breached';
  }

  const lowered = password.toLowerCase();

  return SERVICE_NAME.test(password) ||
    accountWords(account).some((word) => lowered.includes(word))
    ? 'context_word'
    : null;
}

function accountWords({ email, name }: PasswordAccount): Array<string> {
  const at = email.lastIndexOf('@');
  const localPart = at === -1 ? email : email.slice(0, at);
  const parts = `${localPart} ${name ?? ''}`.toLowerCase().split(/[\s.\-_+]+/u);

  return parts.filter(
    (part) => Array.from(part).length >= MIN_ACCOUNT_WORD_CODE_POINTS,
  );
}

export function passwordRejection(
  code: PasswordRuleFailure,
): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    message: PASSWORD_REJECTION_MESSAGES[code],
    code: `password_${code}`,
  });
}

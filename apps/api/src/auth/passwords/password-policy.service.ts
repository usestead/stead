import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { type BloomFilter, parseBloomFilter } from './bloom-filter';
import {
  checkPasswordRules,
  type PasswordAccount,
  type PasswordRuleFailure,
} from './password-rules';

const LIST_FILE = join(__dirname, 'breached-passwords.bloom');

// Pwned Passwords snapshot in LIST_FILE. A refresh changes the file and this digest together.
const LIST_SHA256 =
  '773834db9f2e7a515ff1b48f456d701811cbd227a5ef515a8752daa9fb69c0c3';

/** Reads the list and throws, naming it, when it is missing or does not match the digest. */
export function loadBreachedPasswordList(
  path: string,
  sha256: string,
): BloomFilter {
  try {
    const file = readFileSync(path);

    if (createHash('sha256').update(file).digest('hex') !== sha256) {
      throw new Error('SHA-256 digest does not match');
    }

    return parseBloomFilter(file);
  } catch (error) {
    throw new Error(
      `Breached-password list ${path} cannot be used: ${
        error instanceof Error ? error.message : 'unreadable'
      }`,
      { cause: error },
    );
  }
}

@Injectable()
export class PasswordPolicyService implements OnModuleInit {
  private breached: BloomFilter | undefined;

  // Loaded at startup, never lazily, so a bad list stops the process before it serves sign-in.
  onModuleInit(): void {
    this.breached = loadBreachedPasswordList(LIST_FILE, LIST_SHA256);
  }

  check(
    password: string,
    account: PasswordAccount,
  ): PasswordRuleFailure | null {
    if (!this.breached) {
      throw new Error('Breached-password list is not loaded');
    }

    return checkPasswordRules(password, account, this.breached);
  }
}

import { mapJsonText } from '@workspace/runtime-safety';

/** U+0000, or a surrogate with no partner (the `u` flag skips whole pairs). */
// eslint-disable-next-line no-control-regex -- U+0000 is the character this module exists to replace.
const UNSTORABLE = /[\u0000\uD800-\uDFFF]/gu;

/** `text` with each character Postgres cannot store replaced by U+FFFD. */
export function storableText(text: string): string {
  return text.replaceAll(UNSTORABLE, '\uFFFD');
}

/**
 * `value` as `jsonb` can hold it. `jsonb` rejects a whole document whose
 * strings carry U+0000 or an unpaired surrogate, and tool output, model text,
 * and tool arguments can carry either. The replacement stays visible.
 */
export function storableJson<T>(value: T): T {
  return mapJsonText(value, storableText);
}

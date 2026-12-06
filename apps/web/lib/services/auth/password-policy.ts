import { getApiErrorStatus, readApiFailure } from "@/lib/api/errors";

/** The rule the API enforces: code points at the low end, UTF-8 bytes at
 *  the high end (bcrypt reads 72 bytes). The API stays the authority. */
export const PASSWORD_MIN_CODE_POINTS = 15;
export const PASSWORD_MAX_BYTES = 72;

const SERVICE_NAME = "stead";
const MIN_WORD_CODE_POINTS = 4;

export function countCodePoints(value: string): number {
  return [...value].length;
}

/** The first length rule the password breaks, as the sentence the API uses,
 *  or `null`. Too short is checked first, as the API does. */
export function passwordLengthProblem(password: string): string | null {
  if (countCodePoints(password) < PASSWORD_MIN_CODE_POINTS)
    return `Use at least ${PASSWORD_MIN_CODE_POINTS} characters.`;

  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES)
    return `Use at most ${PASSWORD_MAX_BYTES} bytes.`;

  return null;
}

/** The words of the account that make a weak password, for the strength
 *  estimate: parts of the email's local part and of the name, split as the
 *  API splits them, plus the service name. A preview of the API's rule. */
export function accountWords(
  email: string | null | undefined,
  name: string | null | undefined,
): Array<string> {
  const localPart = (email ?? "").split("@")[0] ?? "";

  const words = `${localPart} ${name ?? ""}`
    .toLowerCase()
    .split(/[\s.\-_+]+/)
    .filter((word) => countCodePoints(word) >= MIN_WORD_CODE_POINTS);

  return [...new Set([...words, SERVICE_NAME])];
}

const REJECTION_CODES: ReadonlySet<string> = new Set([
  "password_too_short",
  "password_too_long",
  "password_breached",
  "password_context_word",
]);

/** The API's sentence when it rejected a new password by rule, for the
 *  password field; `null` for any other failure. */
export function passwordRejection(error: unknown): string | null {
  if (getApiErrorStatus(error) !== 400) return null;

  const { code, message } = readApiFailure(error);

  return code !== undefined && REJECTION_CODES.has(code)
    ? (message ?? null)
    : null;
}

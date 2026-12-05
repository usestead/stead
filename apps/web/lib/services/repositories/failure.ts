import { readApiFailure } from "../../api/errors";

/**
 * The server's own refusal sentence for a repository, checkout, or project-link
 * failure, or `fallback` when the failure carries no typed envelope (a network
 * error, say). The routes answer `{ statusCode, error, code, message }`, and
 * the message is written for a reader — "The worktree holds uncommitted
 * changes." is the refusal a guarded Remove must show, not a generic one.
 */
export function repositoryFailureMessage(error: unknown, fallback: string) {
  return readApiFailure(error).message ?? fallback;
}

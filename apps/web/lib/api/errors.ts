import { z } from "zod";

export type ApiError = {
  readonly status: number;
  readonly info: unknown;
};

export function isApiError(error: unknown): error is ApiError {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  return (
    "info" in error && "status" in error && typeof error.status === "number"
  );
}

export function getApiErrorStatus(error: unknown): number | undefined {
  return isApiError(error) ? error.status : undefined;
}

// No explicit return type: `ApiError.info` is itself `unknown` (this
// function's whole job is surfacing that unparsed field), and inference
// already produces the same `unknown` result an explicit annotation would.
export function getApiErrorInfo(error: unknown) {
  return isApiError(error) ? error.info : undefined;
}

export type ApiFailure = {
  readonly message?: string;
  readonly code?: string;
};

// Each field is parsed on its own, so a mistyped one reads as absent without
// discarding the other. Nest's ValidationPipe answers `message` as an array.
const failureFields = z.record(z.string(), z.unknown());
const failureMessage = z.union([z.string(), z.array(z.string())]);
const failureCode = z.string();

/**
 * The server's sentence and machine-readable code from a failed request, each
 * `undefined` when the failure carries none (a network error, say). A
 * validation 400's array message is joined into one sentence.
 */
export function readApiFailure(error: unknown): ApiFailure {
  const fields = failureFields.safeParse(getApiErrorInfo(error));

  if (!fields.success) return {};

  const message = failureMessage.safeParse(fields.data.message);
  const code = failureCode.safeParse(fields.data.code);
  const sentences = message.success ? [message.data].flat() : [];

  return {
    message:
      sentences
        .map((sentence) => sentence.trim())
        .filter(Boolean)
        .join(" ") || undefined,
    code: code.success ? code.data : undefined,
  };
}

/** The API's own sentence for a failed request, else the transport's. */
export function apiFailureMessage(error: unknown): string {
  const { message } = readApiFailure(error);

  if (message !== undefined) return message;

  return error instanceof Error ? error.message : String(error);
}

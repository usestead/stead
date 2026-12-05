import { describe, expect, it } from "vitest";
import {
  getApiErrorInfo,
  getApiErrorStatus,
  isApiError,
  readApiFailure,
} from "./errors";

describe("API error helpers", () => {
  it("recognizes status-bearing errors with unknown info", () => {
    const error = {
      status: 409,
      info: { code: "name_taken", detail: "Already used" },
    };

    expect(isApiError(error)).toBe(true);
    expect(getApiErrorStatus(error)).toBe(409);
    expect(getApiErrorInfo(error)).toEqual({
      code: "name_taken",
      detail: "Already used",
    });
  });

  it("rejects arbitrary errors and safely returns undefined accessors", () => {
    const error = new Error("network failed");

    expect(isApiError(error)).toBe(false);
    expect(getApiErrorStatus(error)).toBeUndefined();
    expect(getApiErrorInfo(error)).toBeUndefined();
    expect(isApiError({ status: "409", info: {} })).toBe(false);
    expect(isApiError({ status: 409 })).toBe(false);
  });
});

describe("readApiFailure", () => {
  const failed = (
    info:
      | Record<string, string | number | null | Array<string | number | null>>
      | string
      | null,
  ) => Object.assign(new Error("request failed"), { status: 400, info });

  it("reads a string message and a code", () => {
    expect(
      readApiFailure(
        failed({ statusCode: 409, code: "name_taken", message: "Taken." }),
      ),
    ).toEqual({ message: "Taken.", code: "name_taken" });
  });

  it("joins the sentences of a validation array message", () => {
    expect(
      readApiFailure(
        failed({ message: ["name must be a string", " path is required "] }),
      ),
    ).toEqual({
      message: "name must be a string path is required",
      code: undefined,
    });
  });

  it("omits blank, missing, and mistyped fields", () => {
    expect(readApiFailure(failed({ message: "   ", code: 7 }))).toEqual({
      message: undefined,
      code: undefined,
    });
    expect(readApiFailure(failed({ message: [1, null] }))).toEqual({
      message: undefined,
      code: undefined,
    });
    expect(readApiFailure(failed({}))).toEqual({
      message: undefined,
      code: undefined,
    });
  });

  it("returns nothing for a non-envelope error", () => {
    expect(readApiFailure(new TypeError("fetch failed"))).toEqual({});
    expect(readApiFailure(failed("plain text"))).toEqual({});
    expect(readApiFailure(failed(null))).toEqual({});
  });
});

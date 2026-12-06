import { describe, expect, it } from "vitest";

import {
  accountWords,
  passwordLengthProblem,
  passwordRejection,
} from "./password-policy";

describe("passwordLengthProblem", () => {
  it("counts the minimum in code points, not UTF-16 units", () => {
    // 14 emoji are 28 UTF-16 units but 14 code points.
    expect(passwordLengthProblem("😀".repeat(14))).toBe(
      "Use at least 15 characters.",
    );
    expect(passwordLengthProblem("a".repeat(14))).toBe(
      "Use at least 15 characters.",
    );
    expect(passwordLengthProblem("a".repeat(15))).toBeNull();
  });

  it("counts the maximum in UTF-8 bytes", () => {
    expect(passwordLengthProblem("a".repeat(72))).toBeNull();
    expect(passwordLengthProblem("a".repeat(73))).toBe("Use at most 72 bytes.");
    // 40 code points of 2 bytes each are 80 bytes.
    expect(passwordLengthProblem("é".repeat(40))).toBe("Use at most 72 bytes.");
    expect(passwordLengthProblem("é".repeat(36))).toBeNull();
  });
});

describe("accountWords", () => {
  it("splits the email local part and the name, keeps parts of 4 or more", () => {
    expect(
      accountWords("al.turing+news@example.com", "Ada Love-lace_Byron"),
    ).toEqual(["turing", "news", "love", "lace", "byron", "stead"]);
  });

  it("lowercases, drops the domain, and tolerates a missing name or email", () => {
    expect(accountWords("Leon0399@Example.com", null)).toEqual([
      "leon0399",
      "stead",
    ]);
    expect(accountWords(null, undefined)).toEqual(["stead"]);
  });
});

describe("passwordRejection", () => {
  const failure = (
    status: number,
    info: {
      statusCode?: number;
      message: string | Array<string>;
      code?: string;
    },
  ) => ({ status, info });

  it("returns the API sentence for a coded password rejection", () => {
    expect(
      passwordRejection(
        failure(400, {
          statusCode: 400,
          message:
            "This password is common or appears in known data breaches. Choose another.",
          code: "password_breached",
        }),
      ),
    ).toBe(
      "This password is common or appears in known data breaches. Choose another.",
    );
  });

  it("ignores other failures, an uncoded 400, and other statuses", () => {
    expect(
      passwordRejection(failure(400, { message: ["name must be a string"] })),
    ).toBeNull();
    expect(
      passwordRejection(
        failure(400, { message: "Current password is incorrect" }),
      ),
    ).toBeNull();
    expect(
      passwordRejection(
        failure(500, { message: "x", code: "password_breached" }),
      ),
    ).toBeNull();
    expect(passwordRejection(new Error("offline"))).toBeNull();
  });
});

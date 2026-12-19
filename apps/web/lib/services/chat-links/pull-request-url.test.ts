import { describe, expect, it } from "vitest";

import { parsePullRequestUrl, pullRequestReference } from "./pull-request-url";

const URL_7 = "https://github.com/usestead/stead/pull/7";

describe("parsePullRequestUrl", () => {
  it.each([
    ["the API's form", URL_7],
    ["plain http", "http://github.com/usestead/stead/pull/7"],
    ["no scheme", "github.com/usestead/stead/pull/7"],
    ["a query", `${URL_7}?w=1`],
    ["a comment fragment", `${URL_7}#issuecomment-1`],
    ["a query and a fragment", `${URL_7}?tab=1#issuecomment-1`],
    ["surrounding whitespace", `  ${URL_7}\n`],
    [
      "an uppercase scheme and host",
      "HTTPS://GitHub.com/usestead/stead/pull/7",
    ],
  ])("normalizes %s", (_name, text) => {
    expect(parsePullRequestUrl(text)).toEqual({
      url: URL_7,
      owner: "usestead",
      repo: "stead",
      number: 7,
    });
  });

  it("keeps the spelling of the owner and the repository", () => {
    expect(
      parsePullRequestUrl("github.com/Usestead/Stead.JS/pull/7")?.url,
    ).toBe("https://github.com/Usestead/Stead.JS/pull/7");
  });

  it("accepts the largest GraphQL Int", () => {
    expect(
      parsePullRequestUrl("github.com/usestead/stead/pull/2147483647")?.number,
    ).toBe(2_147_483_647);
  });

  it.each([
    ["an empty value", ""],
    ["a pull request sub-page", `${URL_7}/files`],
    ["an issue URL", "https://github.com/usestead/stead/issues/7"],
    ["a number above the limit", "github.com/usestead/stead/pull/2147483648"],
    ["number zero", "github.com/usestead/stead/pull/0"],
    ["a repository URL", "https://github.com/usestead/stead"],
    ["another host", "https://gitlab.com/usestead/stead/pull/7"],
    ["a host that ends in github.com", "notgithub.com/usestead/stead/pull/7"],
    [
      "a host that starts with github.com",
      "github.com.example.test/usestead/stead/pull/7",
    ],
    ["a port", "https://github.com:8443/usestead/stead/pull/7"],
    ["credentials", "https://owner@github.com/usestead/stead/pull/7"],
    ["another scheme", "ftp://github.com/usestead/stead/pull/7"],
    ["a short reference", "usestead/stead#7"],
    ["text around the URL", `see ${URL_7}`],
  ])("refuses %s", (_name, text) => {
    expect(parsePullRequestUrl(text)).toBeUndefined();
  });
});

describe("pullRequestReference", () => {
  it("names the pull request as GitHub does", () => {
    const pullRequest = parsePullRequestUrl(URL_7);

    expect(pullRequest && pullRequestReference(pullRequest)).toBe(
      "usestead/stead#7",
    );
  });
});

import { describe, expect, it } from "vitest";

import { changeReference, parseChangeUrl } from "./change-url";

const URL_7 = "https://github.com/usestead/stead/pull/7";

describe("parseChangeUrl", () => {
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
    expect(parseChangeUrl(text)).toEqual({
      url: URL_7,
      kind: "pull request",
      repository: "usestead/stead",
      number: 7,
      shortReference: "#7",
    });
  });

  it("keeps the spelling of the owner and the repository", () => {
    expect(parseChangeUrl("github.com/Usestead/Stead.JS/pull/7")?.url).toBe(
      "https://github.com/Usestead/Stead.JS/pull/7",
    );
  });

  it("accepts the largest GraphQL Int", () => {
    expect(
      parseChangeUrl("github.com/usestead/stead/pull/2147483647")?.number,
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
    expect(parseChangeUrl(text)).toBeUndefined();
  });
});

describe("a GitLab merge request URL", () => {
  const MR_7 = "https://gitlab.com/group/sub/project/-/merge_requests/7";

  it.each([
    ["the API's form", MR_7],
    ["no scheme", MR_7.slice("https://".length)],
    ["a comment fragment", `${MR_7}#note_1`],
    [
      "a URL without /-/",
      "https://gitlab.com/group/sub/project/merge_requests/7",
    ],
  ])("normalizes %s", (_name, text) => {
    expect(parseChangeUrl(text)).toEqual({
      url: MR_7,
      kind: "merge request",
      repository: "group/sub/project",
      number: 7,
      shortReference: "!7",
    });
  });

  it.each([
    ["a sub-page", `${MR_7}/diffs`],
    ["an issue", "https://gitlab.com/group/project/-/issues/7"],
    ["a group without a project", "https://gitlab.com/group/merge_requests/7"],
    ["another host", "https://gitlab.example.com/g/p/-/merge_requests/7"],
    ["a number above the limit", "gitlab.com/g/p/-/merge_requests/2147483648"],
  ])("refuses %s", (_name, text) => {
    expect(parseChangeUrl(text)).toBeUndefined();
  });
});

describe("changeReference", () => {
  it.each([
    [URL_7, "usestead/stead#7"],
    ["https://gitlab.com/group/project/-/merge_requests/7", "group/project!7"],
  ])("names %s as its forge does", (url, reference) => {
    const change = parseChangeUrl(url);

    expect(change && changeReference(change)).toBe(reference);
  });
});

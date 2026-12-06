import { UserIcon } from "lucide-react";
import { describe, expect, it } from "vitest";

import { activePage, isSectionActive, type RailSection } from "./section-rail";

const account: RailSection = {
  key: "account",
  label: "Account & security",
  icon: UserIcon,
  href: "/settings/account",
  pages: [{ href: "/settings/account/password", label: "Change password" }],
};

describe("section matching", () => {
  it("matches the section and its sub-pages, not a sibling that shares the prefix", () => {
    expect(isSectionActive(account, "/settings/account")).toBe(true);
    expect(isSectionActive(account, "/settings/account/password")).toBe(true);
    expect(isSectionActive(account, "/settings/accounting")).toBe(false);
  });

  it("matches a sub-page by path segment", () => {
    expect(activePage(account, "/settings/account/password")?.label).toBe(
      "Change password",
    );
    expect(
      activePage(account, "/settings/account/password-reset"),
    ).toBeUndefined();
    expect(activePage(account, "/settings/account")).toBeUndefined();
  });
});

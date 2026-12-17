import { describe, expect, it } from "vitest";

import { roleAtLeast } from "@/lib/roles";
import { deriveTeamKey, formatIssueKey } from "@/lib/team-key";
import { slugify } from "@/lib/utils";

describe("roleAtLeast", () => {
  it("ranks roles correctly", () => {
    expect(roleAtLeast("OWNER", "ADMIN")).toBe(true);
    expect(roleAtLeast("ADMIN", "MEMBER")).toBe(true);
    expect(roleAtLeast("MEMBER", "ADMIN")).toBe(false);
  });
});

describe("slugify", () => {
  it("creates url-safe slugs", () => {
    expect(slugify("Acme Engineering!")).toBe("acme-engineering");
  });
});

describe("issueKey", () => {
  it("builds a short prefix key", () => {
    expect(formatIssueKey(deriveTeamKey("acme-engineering"), 12)).toBe(
      "ACM-12",
    );
  });

  it("skips separators instead of keeping them, so a short first word still reads well", () => {
    // The regression: the raw first three characters of `qa-team` gave `QA--1`.
    expect(formatIssueKey(deriveTeamKey("qa-team"), 1)).toBe("QAT-1");
    expect(formatIssueKey(deriveTeamKey("a-b-c"), 7)).toBe("ABC-7");
    expect(deriveTeamKey("---")).toBe("VRK");
  });
});

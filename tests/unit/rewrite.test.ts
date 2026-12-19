import { describe, expect, it } from "vitest";

import { rewriteLinearLinks } from "@/lib/import/rewrite";

const target = {
  origin: "http://localhost:23817",
  workspaceSlug: "acme",
  teamKeys: ["ENG", "ENGINEERING"],
};

describe("rewriteLinearLinks", () => {
  it("points a Linear issue link at the same issue here", () => {
    expect(
      rewriteLinearLinks(
        "See https://linear.app/old/issue/ENG-123/fix-login and https://linear.app/old/issue/ENG-1.",
        target,
      ),
    ).toBe(
      "See http://localhost:23817/acme/issue/ENG-123 and http://localhost:23817/acme/issue/ENG-1.",
    );
  });

  it("leaves other teams' identifiers and unrelated Linear pages alone", () => {
    const text =
      "DES-3: https://linear.app/old/issue/DES-3 and a project: https://linear.app/old/project/web";

    expect(rewriteLinearLinks(text, target)).toBe(text);
  });

  it("works inside a Markdown link and in plain text, several times over", () => {
    expect(
      rewriteLinearLinks(
        "[a](https://linear.app/old/issue/ENG-7/a) b https://linear.app/old/issue/ENG-8 c",
        target,
      ),
    ).toBe(
      "[a](http://localhost:23817/acme/issue/ENG-7) b http://localhost:23817/acme/issue/ENG-8 c",
    );
  });

  it("does nothing without a place to point at", () => {
    expect(rewriteLinearLinks("https://linear.app/old/issue/ENG-1", { ...target, origin: "" })).toBe(
      "https://linear.app/old/issue/ENG-1",
    );
    expect(rewriteLinearLinks("x", { ...target, teamKeys: [] })).toBe("x");
    expect(rewriteLinearLinks(null, target)).toBe("");
  });
});

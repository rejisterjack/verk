import { describe, expect, it } from "vitest";

import {
  githubSignature,
  matchIssueNumber,
  pullRequestComment,
  verifyGithubSignature,
} from "@/lib/github";

describe("github webhook helpers", () => {
  it("matches the team prefix and rejects a foreign key", () => {
    const team = { slug: "acme-engineering", key: "ACM" };

    expect(matchIssueNumber("Fix ACM-12 login", team)).toBe(12);
    expect(matchIssueNumber("acme-engineering-4", team)).toBe(4);
    expect(matchIssueNumber("OTHER-9", team)).toBeNull();
  });

  it("still matches the key a team had before it was renamed", () => {
    const team = {
      slug: "acme-engineering",
      key: "ENG",
      keyAliases: [{ key: "ACM" }],
    };

    expect(matchIssueNumber("Fix ENG-3", team)).toBe(3);
    expect(matchIssueNumber("Fix ACM-3", team)).toBe(3);
    expect(matchIssueNumber("Fix OLD-3", team)).toBeNull();
  });

  it("verifies the HMAC and includes the Verk issue URL", () => {
    const raw = "{\"action\":\"opened\"}";
    const signature = githubSignature("secret", raw);

    expect(verifyGithubSignature("secret", raw, signature)).toBe(true);
    expect(verifyGithubSignature("secret", raw, "sha256=nope")).toBe(false);
    process.env.AUTH_URL = "https://verk.example";
    expect(pullRequestComment("DONE", { slug: "acme" }, 3)).toContain(
      "https://verk.example/t/acme/issues/3",
    );
  });
});

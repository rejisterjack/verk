import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { findMentions } from "@/lib/github-events";
import { parseQuery } from "@/lib/search";
import { changeTeamKey } from "@/lib/services/team-keys";
import {
  deriveTeamKey,
  formatIssueKey,
  isValidTeamKey,
  issueKeyFor,
  issueKeyPattern,
  normalizeTeamKey,
  resolveTeamKey,
  teamKeyNames,
} from "@/lib/team-key";

describe("team key helpers", () => {
  it("derives a key from the slug, skipping separators", () => {
    expect(deriveTeamKey("acme-engineering")).toBe("ACM");
    expect(deriveTeamKey("qa-team")).toBe("QAT");
    expect(deriveTeamKey("---")).toBe("VRK");
  });

  it("validates 1-7 upper-case letters or digits starting with a letter", () => {
    expect(isValidTeamKey("ENG")).toBe(true);
    expect(isValidTeamKey("A")).toBe(true);
    expect(isValidTeamKey("ABCDEFG")).toBe(true);
    expect(isValidTeamKey("ABCDEFGH")).toBe(false);
    expect(isValidTeamKey("1AB")).toBe(false);
    expect(isValidTeamKey("eng")).toBe(false);
    expect(isValidTeamKey("EN-G")).toBe(false);
    expect(normalizeTeamKey("  eng ")).toBe("ENG");
  });

  it("prefers the stored key and falls back to the slug", () => {
    expect(resolveTeamKey({ slug: "acme-engineering", key: "ENG" })).toBe(
      "ENG",
    );
    expect(resolveTeamKey({ slug: "acme-engineering", key: null })).toBe("ACM");
    expect(issueKeyFor({ slug: "acme", key: "WEB" }, 4)).toBe("WEB-4");
    expect(formatIssueKey("ENG", null)).toBe("ENG-TMP");
  });

  it("lists the key, the old keys and the slug without duplicates", () => {
    expect(
      teamKeyNames({
        slug: "acme",
        key: "ENG",
        keyAliases: [{ key: "ACM" }, { key: "ENG" }],
      }),
    ).toEqual(["ENG", "ACM", "acme"]);
  });

  it("builds a pattern that matches any of the keys", () => {
    const re = new RegExp(issueKeyPattern(["ENG", "ACM"]));

    expect(re.exec("fix ACM-12")?.[1]).toBe("12");
    expect(re.exec("fix ENG-7")?.[1]).toBe("7");
    expect(re.exec("fix WEB-7")).toBeNull();
  });
});

describe("mentions and search after a rename", () => {
  const team = {
    slug: "acme-engineering",
    key: "ENG",
    keyAliases: [{ key: "ACM" }],
  };

  it("finds mentions by the current key and by an old one", () => {
    expect(findMentions("Fixes ACM-3 and ENG-4", team)).toEqual([
      { number: 3, closes: true },
      { number: 4, closes: false },
    ]);
  });

  it("parses an issue key in a search query under any of the keys", () => {
    expect(parseQuery("ENG-12", ["ENG", "ACM"]).issueNumber).toBe(12);
    expect(parseQuery("acm-12", ["ENG", "ACM"]).issueNumber).toBe(12);
    expect(parseQuery("WEB-12", ["ENG", "ACM"]).issueNumber).toBeNull();
    expect(parseQuery("ENG-12", "ENG").issueNumber).toBe(12);
  });
});

describe("changeTeamKey", () => {
  function fakeDb(taken: { team?: boolean; alias?: boolean } = {}) {
    return {
      team: {
        findFirst: vi.fn().mockResolvedValue(taken.team ? { id: "other" } : null),
        update: vi.fn().mockResolvedValue({}),
      },
      teamKeyAlias: {
        findFirst: vi
          .fn()
          .mockResolvedValue(taken.alias ? { id: "alias" } : null),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        upsert: vi.fn().mockResolvedValue({}),
      },
    };
  }
  const team = { id: "t1", workspaceId: "w1", key: "ACM" };

  it("keeps the old key as an alias", async () => {
    const db = fakeDb();

    await expect(changeTeamKey(db as never, team, "ENG")).resolves.toBe(true);
    expect(db.team.update).toHaveBeenCalledWith({
      where: { id: "t1" },
      data: { key: "ENG" },
    });
    expect(db.teamKeyAlias.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId_key: { workspaceId: "w1", key: "ACM" } },
      }),
    );
  });

  it("does nothing when the key is unchanged", async () => {
    const db = fakeDb();

    await expect(changeTeamKey(db as never, team, "ACM")).resolves.toBe(false);
    expect(db.team.update).not.toHaveBeenCalled();
  });

  it("refuses a key another team uses or keeps as an alias", async () => {
    await expect(
      changeTeamKey(fakeDb({ team: true }) as never, team, "WEB"),
    ).rejects.toThrow(/already used/);
    await expect(
      changeTeamKey(fakeDb({ alias: true }) as never, team, "WEB"),
    ).rejects.toThrow(/already used/);
  });
});

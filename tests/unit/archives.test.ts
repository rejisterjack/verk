import { describe, expect, it } from "vitest";

import {
  ARCHIVE_VIEW_LABELS,
  ARCHIVE_VIEWS,
  archiveHref,
  archiveQueryParam,
  deletedAgo,
  issueIdentifier,
  parseArchiveView,
  restoreWindow,
} from "@/lib/archives";

/**
 * The team's archives are two views of two different things: what was archived (kept) and what
 * was deleted (recoverable for a while). Mixing the two is audit finding G01.
 */

const NOW = new Date("2026-07-01T12:00:00.000Z");
const ago = (iso: string) => new Date(`${iso}T09:00:00.000Z`);

describe("archive views", () => {
  it("names every view", () => {
    expect(ARCHIVE_VIEWS.map((view) => ARCHIVE_VIEW_LABELS[view])).toEqual([
      "Archived",
      "Projects",
      "Cycles",
      "Recently deleted",
    ]);
  });

  it("reads the view from `?archived=`, and nothing else", () => {
    // `true` is what every existing link to the archive already carries.
    expect(parseArchiveView("true")).toBe("archived");
    expect(parseArchiveView("deleted")).toBe("deleted");
    expect(parseArchiveView(undefined)).toBeNull();
    expect(parseArchiveView("")).toBeNull();
    expect(parseArchiveView("false")).toBeNull();
    expect(parseArchiveView("1")).toBeNull();
    // A repeated parameter arrives as an array; it names no view.
    expect(parseArchiveView(["true"])).toBeNull();
  });

  it("puts a view in the URL and reads the same view back", () => {
    for (const view of ARCHIVE_VIEWS) {
      const href = archiveHref("acme", view);
      const query = new URL(href, "http://localhost:23817").searchParams;

      expect(href).toBe(`/t/acme/issues?archived=${archiveQueryParam(view)}`);
      expect(parseArchiveView(query.get("archived"))).toBe(view);
    }
  });
});

describe("recently deleted wording", () => {
  it("says when an issue was deleted, by day", () => {
    expect(deletedAgo(ago("2026-07-01"), NOW)).toBe("today");
    expect(deletedAgo(ago("2026-06-30"), NOW)).toBe("yesterday");
    expect(deletedAgo(ago("2026-06-18"), NOW)).toBe("13 days ago");
    // Accepts what a server component hands over: the date as text.
    expect(deletedAgo("2026-06-18T09:00:00.000Z", NOW)).toBe("13 days ago");
  });

  it("says how long is left, in whole days, and when it ran out", () => {
    expect(restoreWindow(30)).toBe("30 days left to restore");
    expect(restoreWindow(1)).toBe("1 day left to restore");
    expect(restoreWindow(0)).toBe("Its recovery window has ended");
  });

  it("names an issue by its team key and number", () => {
    expect(issueIdentifier("ENG", 12)).toBe("ENG-12");
    expect(issueIdentifier(null, 12)).toBeNull();
    expect(issueIdentifier("ENG", null)).toBeNull();
  });
});
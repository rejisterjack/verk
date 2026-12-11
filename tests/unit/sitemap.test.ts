import { describe, expect, it } from "vitest";

import sitemap from "@/app/sitemap";

describe("sitemap", () => {
  it("lists every public page, including the legal pages the ship gate requires", () => {
    const paths = sitemap().map((entry) => new URL(entry.url).pathname);

    expect(paths).toEqual([
      "/",
      "/docs",
      "/about",
      "/privacy",
      "/terms",
      "/login",
      "/onboarding",
    ]);
  });

  it("never leaks signed-in team routes", () => {
    const paths = sitemap().map((entry) => new URL(entry.url).pathname);

    expect(paths.some((path) => path.startsWith("/t/") || path.startsWith("/w/"))).toBe(
      false,
    );
  });
});

import { describe, expect, it } from "vitest";

import { usesDirectPostgres } from "@/lib/prisma-adapter";

describe("usesDirectPostgres", () => {
  it("uses TCP for a local Docker Postgres URL", () => {
    expect(
      usesDirectPostgres("postgresql://verk:verk@localhost:5432/verk"),
    ).toBe(true);
    expect(
      usesDirectPostgres("postgresql://verk:verk@127.0.0.1:5432/verk"),
    ).toBe(true);
  });

  it("uses TCP for any other reachable Postgres, not only localhost", () => {
    // A compose network names the database by its service; a VM or a managed
    // database by its own hostname. None of them speaks Neon's protocol.
    expect(usesDirectPostgres("postgresql://verk:verk@db:5432/verk")).toBe(true);
    expect(
      usesDirectPostgres("postgresql://verk:verk@db.internal:5432/verk?sslmode=require"),
    ).toBe(true);
  });

  it("keeps the Neon driver for a Neon host", () => {
    expect(
      usesDirectPostgres(
        "postgresql://user:pass@ep-xxx.region.aws.neon.tech/neondb?sslmode=require",
      ),
    ).toBe(false);
  });

  it("does not treat a broken URL as reachable", () => {
    expect(usesDirectPostgres("not a url")).toBe(false);
    expect(usesDirectPostgres("")).toBe(false);
  });
});

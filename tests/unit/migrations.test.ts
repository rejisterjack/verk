import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = join(process.cwd(), "prisma", "migrations");
const SCHEMA_PATH = join(process.cwd(), "prisma", "schema.prisma");

/** A migration folder is `<14-digit timestamp>_<snake_case name>` with one `migration.sql`. */
const MIGRATION_NAME = /^\d{14}_[a-z0-9_]+$/;

/**
 * `prisma migrate deploy` applies these folders in name order, so the names themselves are
 * the contract. The CI drift check (`prisma migrate diff`) proves they reproduce
 * `schema.prisma`; this test proves the folder is in a state that check can trust.
 */
describe("migrations", () => {
  it("are locked to postgresql, the only supported database", () => {
    const lock = readFileSync(
      join(MIGRATIONS_DIR, "migration_lock.toml"),
      "utf8",
    );

    expect(lock).toMatch(/provider\s*=\s*"postgresql"/);
    expect(readFileSync(SCHEMA_PATH, "utf8")).toMatch(
      /datasource db \{\s*provider\s*=\s*"postgresql"/,
    );
  });

  it("have uniquely named, chronological folders each with one SQL file", () => {
    // readdir order is not guaranteed (ext4), so the listing is sorted before it is checked.
    const entries = readdirSync(MIGRATIONS_DIR).sort();
    const migrations = entries.filter((entry) =>
      statSync(join(MIGRATIONS_DIR, entry)).isDirectory(),
    );

    expect(migrations.length).toBeGreaterThan(0);
    expect(entries.filter((entry) => !migrations.includes(entry))).toEqual([
      "migration_lock.toml",
    ]);

    // Several folders share a timestamp; the name is what `prisma migrate deploy` orders by.
    expect(new Set(migrations).size).toBe(migrations.length);

    for (const [index, name] of migrations.entries()) {
      expect(name, `${name} is not a valid migration folder name`).toMatch(
        MIGRATION_NAME,
      );
      if (index > 0) {
        expect(name.slice(0, 14) >= migrations[index - 1].slice(0, 14)).toBe(
          true,
        );
      }

      const sql = readFileSync(
        join(MIGRATIONS_DIR, name, "migration.sql"),
        "utf8",
      );

      expect(
        sql.trim().length,
        `${name}/migration.sql is empty`,
      ).toBeGreaterThan(0);
      expect(
        readdirSync(join(MIGRATIONS_DIR, name)).sort(),
        `${name} holds more than migration.sql`,
      ).toEqual(["migration.sql"]);
    }
  });

  it("stay additive once shipped, so old deployments keep working", () => {
    // Everything from the platform kernel on is released under the compatibility
    // promise; earlier migrations predate it and may reshape tables freely.
    const ADDITIVE_BASELINE = "20261205160000";
    const destructive =
      /DROP TABLE|DROP COLUMN|DROP TYPE|RENAME COLUMN|RENAME TO|TRUNCATE/im;

    for (const name of readdirSync(MIGRATIONS_DIR)) {
      if (!statSync(join(MIGRATIONS_DIR, name)).isDirectory()) continue;
      if (name.slice(0, 14) < ADDITIVE_BASELINE) continue;

      const sql = readFileSync(
        join(MIGRATIONS_DIR, name, "migration.sql"),
        "utf8",
      );

      expect(
        sql.match(destructive),
        `${name} contains a destructive statement`,
      ).toBeNull();
    }
  });

  it("give every new migration its own timestamp", () => {
    // Four pairs of folders from before this rule share a timestamp, so the order
    // between them rests on the name tiebreak. From UNIQUE_FROM on, a timestamp
    // identifies exactly one migration.
    const UNIQUE_FROM = "20261216100000";
    const stamps = readdirSync(MIGRATIONS_DIR)
      .filter((entry) => statSync(join(MIGRATIONS_DIR, entry)).isDirectory())
      .map((entry) => entry.slice(0, 14))
      .filter((stamp) => stamp >= UNIQUE_FROM);
    const duplicates = stamps.filter(
      (stamp, index) => stamps.indexOf(stamp) !== index,
    );

    expect(duplicates).toEqual([]);
  });
});

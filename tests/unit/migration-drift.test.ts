import { describe, expect, it } from "vitest";

import { isExpectedMigrationDrift } from "@/lib/migration-drift";

describe("migration drift allowlist", () => {
  it("accepts only the pgvector embedding index", () => {
    expect(
      isExpectedMigrationDrift(`
[*] Changed the \`SearchDocument\` table
  [-] Removed index on columns (embedding)
`),
    ).toBe(true);
  });

  it("rejects unrelated and additional schema drift", () => {
    expect(
      isExpectedMigrationDrift(`
[*] Changed the \`SearchDocument\` table
  [-] Removed index on columns (embedding)
[*] Changed the \`Issue\` table
  [+] Added column \`unexpected\`
`),
    ).toBe(false);
    expect(
      isExpectedMigrationDrift(`
[*] Changed the \`SearchDocument\` table
  [-] Removed index on columns (embedding)
[*] Changed the \`Issue\` table
  [~] Altered column \`title\`
`),
    ).toBe(false);
    expect(isExpectedMigrationDrift("No difference detected.")).toBe(false);
  });
});

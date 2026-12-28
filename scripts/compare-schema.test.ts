import { expect, test } from "bun:test";
import { compare, migrations, referenceRawSql } from "./compare-schema.mts";

test("the migrated schema covers the pinned source declarations", () => {
  const { stats, problems } = compare(migrations);
  expect(problems).toEqual([]);
  expect(stats).toEqual({ models: 139, columns: 1374, indexes: 341, relations: 263, enumChecks: 46 });
});

test("column, enum, default, index and delete-action differences fail independently", () => {
  const broken = [...migrations];
  broken[0] = broken[0]
    .replace('"disabled" INTEGER NOT NULL DEFAULT 0', '"disabled" INTEGER NOT NULL DEFAULT 1')
    .replace('"image" TEXT,', "")
    .replace('CHECK ("role" IN (\'OWNER\', \'ADMIN\', \'MEMBER\', \'GUEST\'))', "");
  const { problems } = compare([...broken.slice(0, 4)]);
  for (const description of [
    "User.disabled default", "User.image type", "role enum", "SearchDocument index title",
    "KnowledgeSpaceGrant.workspace foreign key", "DocumentGrant.workspace foreign key",
  ]) expect(problems.some(problem => problem.includes(description))).toBe(true);
});

test("raw migration inventory and exclusive targets stay pinned", () => {
  expect(referenceRawSql()).toEqual({indexes:346, partial:0, checks:4});
  const changed = migrations.map(sql => sql.replace('"projectId" <> "dependsOnId"', '"projectId" = "dependsOnId"')
    .replaceAll('IS NOT NULL)) = 1)', 'IS NOT NULL)) = 2)')
    .replace("= 'EVIDENCE')) = 1)", "= 'EVIDENCE')) = 2)"));
  const { problems } = compare(changed);
  for (const label of ["ProjectDependency self", "DocumentLink target", "PhaseRequirement target", "PlanningSubscription target"])
    expect(problems.some(p=>p.includes(label))).toBe(true);
});

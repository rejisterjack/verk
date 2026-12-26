import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const readJson = async (path: string) => Bun.file(resolve(root, path)).json();
const [status, plan, scope, ledger] = await Promise.all([
  readJson("docs/status/project-status.json"),
  readJson("docs/status/implementation-plan.json"),
  readJson("docs/status/audit-scope.json"),
  readJson("docs/status/parity-ledger.json"),
]);
const failures: string[] = [];
const check = (condition: unknown, message: string) => { if (!condition) failures.push(message); };
const sameSet = (left: Iterable<string>, right: Iterable<string>) => {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
};
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

check(status.schemaVersion === 1, "project-status schemaVersion must be 1");
check(plan.schemaVersion === 1, "implementation-plan schemaVersion must be 1");
check(scope.schemaVersion === 1, "audit-scope schemaVersion must be 1");
check(ledger.schemaVersion === 1, "parity-ledger schemaVersion must be 1");
check(scope.mobile?.included === false && scope.mobile?.decision === "accepted_gap", "mobile must be an explicit accepted out-of-scope decision");
check(/^[0-9a-f]{40}$/.test(scope.legacyBaseline?.resolvedCommit), "legacy baseline must record a full commit SHA");
check(/^[0-9a-f]{64}$/.test(scope.legacyBaseline?.inventorySha256), "legacy baseline must record an inventory SHA-256");
check(Array.isArray(scope.authoritativeInputs) && scope.authoritativeInputs.length === 4, "audit-scope must list four authoritative inputs");
check(scope.authoritativeInputs.every((path: string) => typeof path === "string" && path.length > 0), "authoritative input paths must be non-empty strings");
check(plan.authoritativeInputs.includes("docs/status/audit-scope.json") && plan.authoritativeInputs.includes("docs/status/parity-ledger.json"), "plan must cite the authoritative scope and parity ledger");

const statusValues = new Set(["Done", "Partial", "Pending", "Broken", "Unknown"]);
const capabilities = status.capabilities as Array<any>;
const capabilityIds = capabilities.map((capability) => capability.id);
check(capabilities.every((capability) => /^P\d+-(?:C|A)\d+$/.test(capability.id)), "capability IDs must match P<phase>-C/A<number>");
check(new Set(capabilityIds).size === capabilityIds.length, "capability IDs must be unique");
check(capabilities.every((capability) => statusValues.has(capability.status)), "capability statuses must use the declared status vocabulary");
check(capabilities.every((capability) => capability.phase === Number(capability.id.match(/^P(\d+)/)?.[1])), "capability phase must match its ID");

const computedStatusCounts = Object.fromEntries([...statusValues].map((value) => [value, capabilities.filter((capability) => capability.status === value).length]));
check(status.summary.totalCapabilities === capabilities.length, "summary totalCapabilities does not match capabilities");
for (const value of statusValues) check(status.summary.counts[value] === computedStatusCounts[value], `summary count mismatch for ${value}`);
const weights = status.methodology.weights;
const weightedPoints = sum(capabilities.map((capability) => weights[capability.status]));
check(Math.abs(status.summary.weightedPoints - weightedPoints) < 1e-9, "summary weightedPoints mismatch");
check(Math.abs(status.summary.weightedCompletionPercent - Number((weightedPoints / capabilities.length * 100).toFixed(1))) < 1e-9, "summary weightedCompletionPercent mismatch");

for (const phase of status.phases as Array<any>) {
  const members = capabilities.filter((capability) => capability.phase === phase.id);
  check(phase.capabilityCount === members.length, `status phase ${phase.id} capabilityCount mismatch`);
  for (const value of statusValues) check(phase.counts[value] === members.filter((capability) => capability.status === value).length, `status phase ${phase.id} ${value} mismatch`);
  const points = sum(members.map((capability) => weights[capability.status]));
  check(Math.abs(phase.weightedPoints - points) < 1e-9, `status phase ${phase.id} weightedPoints mismatch`);
  check(Math.abs(phase.weightedCompletionPercent - Number((points / members.length * 100).toFixed(1))) < 1e-9, `status phase ${phase.id} completion mismatch`);
}

const tasks = plan.tasks as Array<any>;
const taskIds = tasks.map((task) => task.id);
const taskById = new Map(tasks.map((task) => [task.id, task]));
const taskStatuses = new Set(["Planned", "Completed"]);
check(new Set(taskIds).size === taskIds.length, "task IDs must be unique");
check(tasks.every((task) => /^(?:FND|SUR|JOB|BE|CLI|QA|REL)-\d{3}$/.test(task.id)), "task IDs must use a recognized prefix and three digits");
check(tasks.every((task) => taskStatuses.has(task.status)), "task status must be Planned or Completed");
check(tasks.filter((task) => task.phase === 1).every((task) => task.status === "Completed"), "all Phase 1 tasks must be Completed");
check(tasks.every((task, index) => task.order === index + 1), "task order must be contiguous and match array order");
for (const task of tasks) {
  check(Array.isArray(task.dependsOn) && task.dependsOn.every((id: string) => taskById.has(id)), `${task.id} has an unknown dependency`);
  check(task.dependsOn.every((id: string) => taskById.get(id).order < task.order), `${task.id} dependencies must precede it`);
  check(task.sourceCapabilities.every((id: string) => capabilityIds.includes(id)), `${task.id} has an unknown capability`);
}
const visiting = new Set<string>();
const visited = new Set<string>();
const visit = (id: string) => {
  if (visiting.has(id)) { failures.push(`dependency cycle includes ${id}`); return; }
  if (visited.has(id)) return;
  visiting.add(id);
  for (const dependency of taskById.get(id).dependsOn) visit(dependency);
  visiting.delete(id);
  visited.add(id);
};
taskIds.forEach(visit);

for (const phase of plan.phaseSummary as Array<any>) {
  const members = tasks.filter((task) => task.phase === phase.phase);
  check(phase.taskCount === members.length, `plan phase ${phase.phase} taskCount mismatch`);
  check(Math.abs(phase.estimatePersonDays - sum(members.map((task) => task.estimatePersonDays))) < 1e-9, `plan phase ${phase.phase} estimate mismatch`);
  check(members.every((task) => task.phaseName === phase.name), `plan phase ${phase.phase} name mismatch`);
}

const nonDone = capabilities.filter((capability) => capability.status !== "Done").map((capability) => capability.id);
const linkedCapabilities = tasks.flatMap((task) => task.sourceCapabilities);
check(plan.sourceStatusCounts.nonDone === nonDone.length, "plan nonDone source count mismatch");
for (const value of ["Partial", "Pending", "Broken"]) {
  check(plan.sourceStatusCounts[value] === computedStatusCounts[value], `plan sourceStatusCounts.${value} mismatch`);
}
check(sameSet(nonDone, linkedCapabilities), "plan capability links must cover exactly the non-Done capability IDs");

const expectedGapIds = Array.from({ length: 18 }, (_, index) => `G${String(index + 1).padStart(2, "0")}`);
const scopeGapIds = Object.keys(scope.inferredGaps);
const planGapIds = Object.keys(plan.inferredGapCatalog);
const linkedGapIds = tasks.flatMap((task) => task.inferredGaps);
check(sameSet(scopeGapIds, expectedGapIds), "audit-scope must authoritatively define exactly G01-G18");
check(sameSet(planGapIds, scopeGapIds), "plan gap catalog IDs must match audit-scope");
check(sameSet(linkedGapIds, scopeGapIds), "plan task links must cover exactly G01-G18");
for (const id of expectedGapIds) check(plan.inferredGapCatalog[id] === scope.inferredGaps[id], `${id} text differs from authoritative audit-scope`);

const parityRows = ledger.rows as Array<any>;
const parityStatuses = new Set(["missing", "implemented_unverified", "verified", "replaced", "accepted_gap"]);
check(ledger.baseline.rowCount === 952 && parityRows.length === 952, "parity ledger must preserve exactly 952 rows");
check(ledger.baseline.resolvedCommit === scope.legacyBaseline.resolvedCommit, "parity ledger baseline commit differs from audit-scope");
check(ledger.baseline.inventorySha256 === scope.legacyBaseline.inventorySha256, "parity ledger inventory digest differs from audit-scope");
check(new Set(parityRows.map((row) => row.id)).size === parityRows.length, "parity row IDs must be unique");
check(parityRows.every((row) => parityStatuses.has(row.status)), "parity rows contain an invalid status");
check(parityRows.every((row) => typeof row.area === "string" && typeof row.description === "string" && typeof row.access === "string" && Array.isArray(row.taskIds) && Array.isArray(row.evidence)), "parity rows must match the ledger row schema");
check(parityRows.every((row) => row.status !== "implemented_unverified" || ledger.baseline.catalogSnapshot !== null), "implemented_unverified requires a reviewed catalog snapshot");
check(parityRows.every((row) => row.taskIds.every((id: string) => taskById.has(id))), "parity rows contain unknown task IDs");
check(parityRows.every((row) => !["missing", "implemented_unverified"].includes(row.status) || row.taskIds.length > 0), "every unresolved parity row needs a plan task");
check(parityRows.every((row) => row.status !== "accepted_gap" || (row.statusReason && row.taskIds.length === 0)), "accepted gaps require a decision reason and no implementation task");
const ledgerStatusCounts = Object.fromEntries([...parityStatuses].map((value) => [value, parityRows.filter((row) => row.status === value).length]));
check(ledger.summary.total === parityRows.length, "parity summary total mismatch");
for (const value of parityStatuses) check(ledger.summary.statuses[value] === ledgerStatusCounts[value], `parity status count mismatch for ${value}`);
for (const [surface, count] of Object.entries(ledger.summary.surfaces)) check(count === parityRows.filter((row) => row.surface === surface).length, `parity surface count mismatch for ${surface}`);

if (failures.length) {
  console.error(failures.map((failure) => `- ${failure}`).join("\n"));
  process.exit(1);
}
console.log(`Status/plan coverage valid: ${capabilities.length} capabilities, ${nonDone.length} non-Done, ${tasks.length} tasks, 18 gaps, ${parityRows.length} parity rows`);

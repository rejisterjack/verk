import { checkLinks, readPlan } from "./read-plan.mts";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const readJson = async (path: string) => Bun.file(resolve(root, path)).json();
const [status, plan, scope, ledger, coverage] = await Promise.all([
  readJson("docs/status/project-status.json"),
  readJson("docs/status/implementation-plan.json"),
  readJson("docs/status/audit-scope.json"),
  readJson("docs/status/parity-ledger.json"),
  readJson("docs/status/audit-coverage.json"),
]);
const failures: string[] = [];
const check = (condition: unknown, message: string) => { if (!condition) failures.push(message); };
const sameSet = (left: Iterable<string>, right: Iterable<string>) => {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
};
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

if (!Array.isArray(status) && status?.schemaVersion !== 1) throw new Error("Expected an audit array or versioned status report");
const current = Array.isArray(plan);
const tasks = readPlan(plan);
const taskById = new Map(tasks.map(task => [task.id, task]));
if (!current) {
  check(!!plan.capabilityCatalog, "Missing legacy capability catalog");
}
check(scope.schemaVersion === 1, "audit-scope schemaVersion must be 1");
check(ledger.schemaVersion === 1, "parity-ledger schemaVersion must be 1");
check(scope.mobile?.included === false && scope.mobile?.decision === "accepted_gap", "mobile must be an explicit accepted out-of-scope decision");
for (const capability of ["approved transport", "touch", "share", "push", "camera", "background sync"]) {
  check(scope.mobile?.reopeningRequirements?.includes(capability), "Missing mobile reopening requirement " + capability);
}
check(/^[0-9a-f]{40}$/.test(scope.legacyBaseline?.resolvedCommit), "legacy baseline must record a full commit SHA");
check(/^[0-9a-f]{64}$/.test(scope.legacyBaseline?.inventorySha256), "legacy baseline must record an inventory SHA-256");
check(Array.isArray(scope.authoritativeInputs) && scope.authoritativeInputs.length === 4, "audit-scope must list four authoritative inputs");
check(scope.authoritativeInputs.every((path: string) => typeof path === "string" && path.length > 0), "authoritative input paths must be non-empty strings");
if (!current) check(plan.authoritativeInputs.includes("docs/status/audit-scope.json") && plan.authoritativeInputs.includes("docs/status/parity-ledger.json"), "plan must cite the authoritative scope and parity ledger");

const statusValues = new Set(["Done", "Partial", "Pending", "Broken", "Unknown"]);
// The historical plan links to its original 23 capability IDs. The later
// feature audit uses names and includes L0-L11. Validate each against its own baseline.
const capabilityIds = Object.keys(plan.capabilityCatalog ?? {});
check(capabilityIds.every(id => /^P\d+-(?:C|A)\d+$/.test(id)), "invalid plan capability ID");
const audit = Array.isArray(status) ? status : status.capabilities;
if (!Array.isArray(audit) || !audit.length) throw new Error("No audit rows found");
if (Array.isArray(status)) {
  const text = (value: unknown) => typeof value === "string" && value.trim().length > 0;
  const features = new Set<string>();
  for (const [index, row] of audit.entries()) {
    if (!row || !text(row.feature)) throw new Error(`Missing feature at audit index ${index}`);
    check(!features.has(row.feature), `Duplicate audit feature: ${row.feature}`);
    features.add(row.feature);
    check((Number.isInteger(row.phase) && row.phase >= 0 && row.phase <= 7) ||
      (typeof row.phase === "string" && /^L(?:[0-9]|1[01])$/.test(row.phase)), `Invalid phase: ${row.feature}`);
    check(statusValues.has(row.status), `Invalid status: ${row.feature}`);
    check(Array.isArray(row.evidence) && row.evidence.length && row.evidence.every(text)
      && text(row.source_doc) && text(row.missing), `Incomplete evidence: ${row.feature}`);
  }
  check(audit.filter(row => Number.isInteger(row.phase)).length === 185 && audit.length === 229,
    "Expected 185 desktop and 44 historical audit rows");
  const linked = new Set<string>();
  for (const [target, names] of Object.entries(coverage)) {
    check((current ? /^(?:FND|SUR|JOB|BE|CLI|QA|REL)-\d{3}$/.test(target) : taskById.has(target)) || (target === "G16" && scope.mobile.decision === "accepted_gap"),
      `Unknown audit coverage target: ${target}`);
    if (!Array.isArray(names) || !names.length) throw new Error(`Invalid coverage list: ${target}`);
    for (const name of names) {
      check(features.has(name) && !linked.has(name), `Unknown or duplicate coverage: ${name}`);
      linked.add(name);
    }
  }
  for (const row of audit) {
    if (row.status !== "Done") check(linked.has(row.feature), `Unmapped audit feature: ${row.feature}`);
  }
} else {
  const capabilities = status.capabilities as Array<any>;

  check(capabilities.every((capability) => /^P\d+-(?:C|A)\d+$/.test(capability.id)), "capability IDs must match P<phase>-C/A<number>");
  check(new Set(capabilities.map(row => row.id)).size === capabilities.length, "capability IDs must be unique");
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
  check(sameSet(capabilityIds, capabilities.filter(row => row.status !== "Done").map(row => row.id)), "status and plan capabilities differ");
  for (const value of ["Partial", "Pending", "Broken"]) check(plan.sourceStatusCounts[value] === computedStatusCounts[value], `source count mismatch: ${value}`);
}

const nonDone = audit.filter(row => row.status !== "Done");
const expectedGapIds = Array.from({ length: 18 }, (_, index) => "G" + String(index + 1).padStart(2, "0"));
const scopeGapIds = Object.keys(scope.inferredGaps);
if (current) {
  check(sameSet(scopeGapIds, expectedGapIds), "Expected G01-G18");
  checkLinks(plan, audit, coverage, scopeGapIds, ledger.rows.flatMap(row => row.taskIds));
} else {
  const tasks = plan.tasks as Array<any>;
  for (const [index, task] of tasks.entries()) {
    if (!task || typeof task.id !== "string" ||
        ![task.dependsOn, task.sourceCapabilities, task.inferredGaps].every(
          list => Array.isArray(list) && list.every(item => typeof item === "string"),
        )) throw new Error(`Invalid task or links at plan index ${index}`);
  }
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
    check(task.dependsOn.every((id: string) => taskById.get(id)?.order < task.order), `${task.id} dependencies must precede it`);
    check(task.sourceCapabilities.every((id: string) => capabilityIds.includes(id)), `${task.id} has an unknown capability`);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visiting.has(id)) { failures.push(`dependency cycle includes ${id}`); return; }
    if (visited.has(id) || !taskById.has(id)) return;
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


  const counts = plan.sourceStatusCounts;
  check(counts.nonDone === capabilityIds.length && counts.Partial + counts.Pending + counts.Broken === counts.nonDone, "plan source counts do not match capability catalog");
  check(sameSet(capabilityIds, tasks.flatMap(task => task.sourceCapabilities)), "plan capability links must cover the original capability catalog");



  const planGapIds = Object.keys(plan.inferredGapCatalog);
  const linkedGapIds = tasks.flatMap((task) => task.inferredGaps);
  check(sameSet(scopeGapIds, expectedGapIds), "audit-scope must authoritatively define exactly G01-G18");
  check(sameSet(planGapIds, scopeGapIds), "plan gap catalog IDs must match audit-scope");
  check(sameSet(linkedGapIds, scopeGapIds), "plan task links must cover exactly G01-G18");
  for (const id of expectedGapIds) check(plan.inferredGapCatalog[id] === scope.inferredGaps[id], `${id} text differs from authoritative audit-scope`);

}

const parityRows = ledger.rows as Array<any>;
const parityStatuses = new Set(["missing", "implemented_unverified", "verified", "replaced", "accepted_gap"]);
check(ledger.baseline.rowCount === 952 && parityRows.length === 952, "parity ledger must preserve exactly 952 rows");
check(ledger.baseline.resolvedCommit === scope.legacyBaseline.resolvedCommit, "parity ledger baseline commit differs from audit-scope");
check(ledger.baseline.inventorySha256 === scope.legacyBaseline.inventorySha256, "parity ledger inventory digest differs from audit-scope");
check(new Set(parityRows.map((row) => row.id)).size === parityRows.length, "parity row IDs must be unique");
const migrations = new Set(["preserve_contract", "service_and_client", "spa_route", "local_auth", "local_worker", "native_or_cli"]);
for (const row of parityRows) {
  const plan = row.planning;
  check(["solo", "organization"].includes(plan?.scope) && migrations.has(plan?.migration),
    `Unknown migration or scope for ${row.id}`);
  if (row.surface.startsWith("mcp_")) {
    const mcp = plan?.mcp;
    check(["read", "write"].includes(mcp?.operation) &&
      ["admin", "member", "guest_scoped"].includes(mcp?.minimumRole) &&
      typeof mcp?.personalOnly === "boolean" && typeof mcp?.destructive === "boolean" &&
      (!mcp.destructive || mcp.operation === "write"), `Invalid MCP permissions for ${row.id}`);
  } else check(!plan?.mcp, `Unexpected MCP permissions for ${row.id}`);
}
check(parityRows.every((row) => parityStatuses.has(row.status)), "parity rows contain an invalid status");
check(parityRows.every((row) => typeof row.area === "string" && typeof row.description === "string" && typeof row.access === "string" && Array.isArray(row.taskIds) && Array.isArray(row.evidence)), "parity rows must match the ledger row schema");
check(parityRows.every((row) => row.status !== "implemented_unverified" || ledger.baseline.catalogSnapshot !== null), "implemented_unverified requires a reviewed catalog snapshot");
if (!current) check(parityRows.every((row) => row.taskIds.every((id: string) => taskById.has(id))), "parity rows contain unknown task IDs");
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
console.log(`Status/plan coverage valid: ${audit.length} audit rows, ${nonDone.length} non-Done, ${tasks.length} tasks, 18 gaps, ${parityRows.length} parity rows`);

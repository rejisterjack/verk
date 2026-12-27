import { qualifyInstallers } from "./installer-matrix.mts";
import { readPlan } from "./read-plan.mts";
import { verifyCandidate } from "./evidence.mts";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const failures: string[] = [];
const check = (condition: unknown, message: string) => {
  if (!condition) failures.push(message);
};
const sameStrings = (left: string[] = [], right: string[] = []) => {
  const a = [...left].sort();
  const b = [...right].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
};
const gitResult = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, stdout: "pipe", stderr: "pipe" });
const currentCommit = new TextDecoder().decode(gitResult.stdout).trim();
check(gitResult.exitCode === 0 && /^[0-9a-f]{40}$/.test(currentCommit), "Current Git commit cannot be resolved");
const statusResult = Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=all"], {
  cwd: root,
  stdout: "pipe",
  stderr: "pipe",
});
const worktreeStatus = new TextDecoder().decode(statusResult.stdout).trim();
check(statusResult.exitCode === 0, "Git worktree status cannot be resolved");
check(worktreeStatus.length === 0, "Release candidate worktree is not clean");

const coverage = Bun.spawnSync(["bun", "scripts/check-status-plan-coverage.mts"], { cwd: root });
check(coverage.exitCode === 0, "Status and plan coverage failed");

const generatorResult = Bun.spawnSync(["bun", "scripts/generate-parity-ledger.mts", "--check", "--snapshot"], {
  cwd: root,
  stdout: "pipe",
  stderr: "pipe",
});
if (generatorResult.exitCode !== 0) {
  const detail = new TextDecoder().decode(generatorResult.stderr).trim().split("\n")[0];
  failures.push(`Parity ledger generation check failed${detail ? `: ${detail}` : ""}`);
}

const plan = await Bun.file(resolve(root, "docs/status/implementation-plan.json")).json();
const tasks = readPlan(plan);
const ledger = await Bun.file(resolve(root, "docs/status/parity-ledger.json")).json() as {
  baseline: { catalogSnapshot: string | null; resolvedCommit: string };
  rows: Array<{
    id: string;
    status: string;
    statusReason: string;
    evidence?: string[];
    replacementContractIds?: string[];
    acceptedGapId?: string;
  }>;
};
const mapping = await Bun.file(resolve(root, "docs/status/parity-mapping.json")).json() as {
  schemaVersion: number;
  catalogSnapshot: string | null;
  evidenceCatalog: string;
  rowOverrides: Record<string, {
    status: string;
    rationale: string;
    evidence?: string[];
    replacementContractIds?: string[];
    acceptedGapId?: string;
  }>;
};
const catalog = await Bun.file(resolve(root, mapping.evidenceCatalog)).json() as {
  schemaVersion: number;
  evidence: Array<{
    id: string;
    command: string;
    testName: string;
    coveredRowIds: string[];
    commit: string;
    platform: string;
    artifactPath: string;
  }>;
  replacementContracts: Array<{ id: string }>;
  acceptedGaps: Array<{ id: string; decision: string }>;
};
const tauri = await Bun.file(resolve(root, "crates/desktop/tauri.conf.json")).json() as { version: string };
const cargo = await Bun.file(resolve(root, "Cargo.toml")).text();
const packageJson = await Bun.file(resolve(root, "package.json")).json() as { version: string };
const changelog = await Bun.file(resolve(root, "CHANGELOG.md")).text();

const cargoVersion = cargo.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
check(Boolean(cargoVersion), "Cargo workspace version is missing");
check(tauri.version === cargoVersion, `Tauri version ${tauri.version} differs from Cargo ${cargoVersion}`);
check(packageJson.version === cargoVersion, `package.json version ${packageJson.version} differs from Cargo ${cargoVersion}`);
check(
  Boolean(cargoVersion && new RegExp(`^## \\[${cargoVersion.replaceAll(".", "\\.")}\\](?:\\s|$)`, "m").test(changelog)),
  `CHANGELOG.md has no ${cargoVersion} release section`,
);

// T112 is the solo release decision itself. Its preflight requires the
// preceding tasks, independently signed by qualification CI before promotion.
const signed = new Set<string>();
const required = Array.isArray(plan) ? tasks.filter(task =>
  typeof task.phase === "number" && task.phase <= 7 && task.id !== "T112") : tasks;
if (!Array.isArray(plan)) {
  for (const task of tasks) check(task.status === "Completed", task.id + " is incomplete");
}
try {
  const results = verifyCandidate(process.env.VERK_EVIDENCE_DIR ?? "",
    process.env.VERK_EVIDENCE_PUBLIC_KEY ?? "", {
      commit: currentCommit, reference: ledger.baseline.resolvedCommit,
      version: process.env.RELEASE_VERSION ?? cargoVersion ?? "", run: process.env.VERK_EVIDENCE_RUN ?? "",
    }, required.map(t => t.id), ledger.rows.filter(row => row.status !== "accepted_gap").map(row => row.id));
  qualifyInstallers(process.env.VERK_EVIDENCE_DIR!, results);
  for (const evidence of catalog.evidence) {
    const result = results.get(evidence.id);
    if (result && sameStrings(result.coveredRowIds, evidence.coveredRowIds) &&
        result.command === evidence.command && result.testName === evidence.testName &&
        result.platform === evidence.platform) signed.add(evidence.id);
    else failures.push("Missing or incompatible candidate evidence for " + evidence.id);
  }
} catch (error) {
  failures.push(error instanceof Error ? error.message : "Candidate evidence rejected");
}

const allowedStatuses = new Set(["missing", "implemented_unverified", "verified", "replaced", "accepted_gap"]);
const ledgerById = new Map(ledger.rows.map((row) => [row.id, row]));
const evidenceById = new Map(catalog.evidence.map((entry) => [entry.id, entry]));
const replacementIds = new Set(catalog.replacementContracts.map((entry) => entry.id));
const acceptedGapById = new Map(catalog.acceptedGaps.map((entry) => [entry.id, entry]));
check(mapping.schemaVersion === 2, "Parity mapping schemaVersion must be 2");
check(catalog.schemaVersion === 1, "Evidence catalog schemaVersion must be 1");
check(ledger.baseline.catalogSnapshot === mapping.catalogSnapshot, "Ledger catalog snapshot differs from parity mapping");
check(ledgerById.size === ledger.rows.length, "Parity ledger contains duplicate row IDs");
check(evidenceById.size === catalog.evidence.length, "Evidence catalog contains duplicate evidence IDs");

for (const evidence of catalog.evidence) {
  check(signed.has(evidence.id) || evidence.commit === currentCommit, `${evidence.id} was recorded for ${evidence.commit}, not current commit ${currentCommit}`);
  check(Boolean(evidence.command && evidence.testName && evidence.platform && evidence.artifactPath), `${evidence.id} is missing required evidence metadata`);
  check(Array.isArray(evidence.coveredRowIds), `${evidence.id} has no covered row IDs`);
  for (const rowId of evidence.coveredRowIds ?? []) {
    check(ledgerById.has(rowId), `${evidence.id} covers unknown row ${rowId}`);
  }
}

for (const [rowId, override] of Object.entries(mapping.rowOverrides)) {
  const row = ledgerById.get(rowId);
  check(Boolean(row), `Parity mapping contains unknown row ${rowId}`);
  if (!row) continue;
  check(row.status === override.status, `${rowId} ledger status differs from parity mapping`);
  check(row.statusReason === override.rationale, `${rowId} ledger rationale differs from parity mapping`);
  check(sameStrings(row.evidence, override.evidence), `${rowId} ledger evidence differs from parity mapping`);
  check(sameStrings(row.replacementContractIds, override.replacementContractIds), `${rowId} ledger replacement contracts differ from parity mapping`);
  check(row.acceptedGapId === override.acceptedGapId, `${rowId} ledger accepted-gap decision differs from parity mapping`);
}

for (const row of ledger.rows) {
  const override = mapping.rowOverrides[row.id];
  check(allowedStatuses.has(row.status), `${row.id} has unknown status ${row.status}`);
  if (!override) check(row.status === "missing", `${row.id} is ${row.status} without a parity-mapping override`);
  check(!["missing", "implemented_unverified"].includes(row.status), `${row.id} is ${row.status}`);
  if (["verified", "replaced"].includes(row.status)) {
    check((row.evidence?.length ?? 0) > 0, `${row.id} has no executable evidence`);
  }
  for (const evidenceId of row.evidence ?? []) {
    const evidence = evidenceById.get(evidenceId);
    check(Boolean(evidence), `${row.id} cites unknown evidence ${evidenceId}`);
    check(Boolean(evidence?.coveredRowIds.includes(row.id)), `${row.id} is not covered by evidence ${evidenceId}`);
    check(signed.has(evidenceId) || evidence?.commit === currentCommit, `${row.id} cites evidence from another commit`);
  }
  if (row.status === "replaced") {
    check((row.replacementContractIds?.length ?? 0) > 0, `${row.id} has no replacement contract`);
    for (const replacementId of row.replacementContractIds ?? []) {
      check(replacementIds.has(replacementId), `${row.id} cites unknown replacement contract ${replacementId}`);
    }
  }
  if (row.status === "accepted_gap") {
    check(Boolean(row.acceptedGapId), `${row.id} has no accepted-gap decision`);
    check(acceptedGapById.get(row.acceptedGapId ?? "")?.decision === "accepted_gap", `${row.id} has no cataloged accepted-gap decision`);
  }
}

const requiredEvidence = [
  "docs/status/evidence/accessibility.md",
  "docs/status/evidence/hardening.md",
  "docs/status/evidence/installer-smoke.md",
  "docs/status/RELEASE_READINESS.md",
];
for (const path of requiredEvidence) {
  const file = Bun.file(resolve(root, path));
  check(await file.exists(), `Required evidence is absent: ${path}`);
  if (await file.exists()) {
    const text = await file.text();
    check(/Status:\s*PASS\b/i.test(text), `${path} does not record Status: PASS`);
    check(!/\b(?:TODO|PENDING|NOT RUN|PLACEHOLDER)\b/i.test(text), `${path} contains incomplete markers`);
  }
}

const refName = process.env.GITHUB_REF_NAME;
if (refName?.startsWith("v")) {
  check(refName === `v${cargoVersion}`, `Release tag ${refName} differs from v${cargoVersion}`);
}

if (failures.length > 0) {
  console.error(`Release readiness failed with ${failures.length} issue(s):`);
  for (const failure of failures.slice(0, 100)) console.error(`- ${failure}`);
  if (failures.length > 100) console.error(`- ...and ${failures.length - 100} more`);
  process.exit(1);
}

console.log(`Release readiness passed for ${cargoVersion}: ${required.length} prerequisite tasks and ${ledger.rows.length} parity rows`);

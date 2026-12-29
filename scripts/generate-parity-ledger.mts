import { isAbsolute, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const parityPath = resolve(root, "docs/parity.md");
const mappingPath = resolve(root, "docs/status/parity-mapping.json");
const outputPath = resolve(root, "docs/status/parity-ledger.json");
const defaultStatusReason = "Legacy contract is not verified against the current Rust application.";
const statuses = ["missing", "implemented_unverified", "verified", "replaced", "accepted_gap"] as const;
const statusSet = new Set<string>(statuses);

const surfaceByHeading: Record<string, string> = {
  "Pages": "pages",
  "API and HTTP handlers": "api_http_handlers",
  "Server actions": "server_actions",
  "MCP tools (Verk surface)": "mcp_verk",
  "MCP tools (Linear compatibility surface)": "mcp_linear",
  "Background jobs": "background_jobs",
  "Domain events": "domain_events",
  "Outbound webhook events": "outbound_webhook_events",
  "GraphQL operations (Team schema — `/api/teams/{teamId}/graphql`)": "graphql_team",
  "GraphQL operations (Linear schema — `/api/graphql`)": "graphql_linear",
};

type RowStatus = typeof statuses[number];

type RowOverride = {
  status: RowStatus;
  rationale: string;
  taskIds?: string[];
  evidence?: string[];
  replacementContractIds?: string[];
  acceptedGapId?: string;
};

type Mapping = {
  schemaVersion: number;
  reviewedBaseline: string;
  catalogSnapshot: string | null;
  evidenceCatalog: string;
  defaultTaskIds: string[];
  surfaceTaskIds: Record<string, string[]>;
  areaTaskIds: Record<string, string[]>;
  rowOverrides: Record<string, RowOverride>;
};

type Evidence = {
  id: string;
  command: string;
  testName: string;
  coveredRowIds: string[];
  commit: string;
  platform: string;
  artifactPath: string;
};

type ReplacementContract = {
  id: string;
  target: string;
  rationale: string;
};

type AcceptedGap = {
  id: string;
  decision: "accepted_gap";
  rationale: string;
};

type EvidenceCatalog = {
  schemaVersion: number;
  evidence: Evidence[];
  replacementContracts: ReplacementContract[];
  acceptedGaps: AcceptedGap[];
};

type AuditScope = {
  legacyBaseline: {
    requestedTag: string;
    resolvedCommit: string;
    inventory: string;
    inventorySha256: string;
    rowCount: number;
  };
};

type ParsedRow = {
  id: string;
  surface: string;
  area: string;
  description: string;
  access: string;
};

// Planning metadata only. A classification never grants access or closes a parity row.
function classify(row: ParsedRow) {
  const organization = /\/api\/(?:scim|auth\/saml)\/|\/invite\/|\/invites?(?:\/|$)|\/members\/|^ACTION:members#|^ACTION:(?:teams|workspaces)#(?:accept|invite|updateWorkspaceMember|removeWorkspaceMember|revokeWorkspaceInvite)|\/approval-policies$/.test(row.id);
  const scope = organization ? "organization" : "solo";
  let migration = "preserve_contract";
  if (row.surface === "server_actions") migration = "service_and_client";
  else if (row.surface === "pages") migration = "spa_route";
  else if (row.id.includes("[...nextauth]")) migration = "local_auth";
  else if (row.surface === "background_jobs") migration = "local_worker";
  else if (row.id.endsWith("/backups/verify")) migration = "native_or_cli";

  if (!row.surface.startsWith("mcp_")) return { scope, migration };
  const tool = row.id.split(":")[1];
  const destructive = /destructive/.test(row.access) || /^(delete|retire|remove)_/.test(tool);
  const read = /\bread\b/.test(row.access);
  if (!read && !/\bwrite\b/.test(row.access)) throw new Error(`Unclassified MCP access: ${row.id}`);
  // The inventory's generic read hint omits role checks in the tagged
  // lib/mcp/tools/{planning,personal,agent,team}.ts and lib/services/linear-tools.ts.
  const linear = row.surface === "mcp_linear";
  const admin = linear
    ? ["retire_issue_label", "restore_issue_label"].includes(tool)
    : /^(?:list_audit_log|list_jobs|get_diagnostics|.*webhook.*|.*automation.*|create_status)$/.test(tool);
  const personalOnly = linear
    ? ["get_notifications", "mark_notification", "delete_attachment", "delete_comment"].includes(tool)
    : ["list_notifications", "update_notifications", "get_issue_schedule", "update_issue_schedule",
        "list_issue_state_history"].includes(tool);
  const memberRead = linear
    ? ["list_release_pipelines", "list_releases", "get_release", "list_release_notes", "get_release_note"].includes(tool)
    : personalOnly || ["list_project_statuses", "list_initiatives", "list_releases", "list_documents",
        "list_customers", "get_customer", "list_views", "list_project_dependencies", "request_context",
        "context_delta"].includes(tool);
  return { scope, migration, mcp: {
    operation: read ? "read" : "write",
    minimumRole: admin ? "admin" : read && !memberRead ? "guest_scoped" : "member",
    personalOnly,
    ...(linear && tool === "save_issue_label" ? { updateRole: "admin" } : {}),
    destructive,
  }};
}

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const unique = (values: string[], label: string) => {
  if (new Set(values).size !== values.length) throw new Error(`${label} must not contain duplicates`);
};
const uniqueSorted = (values: string[]) => [...new Set(values)].sort();
const currentCommit = () => {
  const result = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error("Cannot resolve the current Git commit for evidence validation");
  const commit = new TextDecoder().decode(result.stdout).trim();
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Git returned an invalid commit: ${commit}`);
  return commit;
};

function validateRepositoryPath(path: unknown, label: string) {
  if (!nonEmpty(path)) throw new Error(`${label} must be a non-empty repository-relative path`);
  const absolutePath = resolve(root, path);
  const fromRoot = relative(root, absolutePath);
  if (isAbsolute(path) || fromRoot === ".." || fromRoot.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)) {
    throw new Error(`${label} must stay within the repository`);
  }
}

function validateCatalog(catalog: EvidenceCatalog, rowIds: Set<string>, commit: string) {
  if (catalog.schemaVersion !== 1) throw new Error("Evidence catalog schemaVersion must be 1");
  if (!Array.isArray(catalog.evidence)) throw new Error("Evidence catalog evidence must be an array");
  if (!Array.isArray(catalog.replacementContracts)) throw new Error("Evidence catalog replacementContracts must be an array");
  if (!Array.isArray(catalog.acceptedGaps)) throw new Error("Evidence catalog acceptedGaps must be an array");

  const evidenceIds = catalog.evidence.map((entry) => entry.id);
  const replacementIds = catalog.replacementContracts.map((entry) => entry.id);
  const acceptedGapIds = catalog.acceptedGaps.map((entry) => entry.id);
  unique(evidenceIds, "Evidence IDs");
  unique(replacementIds, "Replacement contract IDs");
  unique(acceptedGapIds, "Accepted-gap IDs");

  for (const entry of catalog.evidence) {
    if (!nonEmpty(entry.id)) throw new Error("Evidence ID must be non-empty");
    if (!nonEmpty(entry.command)) throw new Error(`${entry.id}: command is required`);
    if (!nonEmpty(entry.testName)) throw new Error(`${entry.id}: testName is required`);
    if (!Array.isArray(entry.coveredRowIds)) throw new Error(`${entry.id}: coveredRowIds must be an array`);
    unique(entry.coveredRowIds, `${entry.id}: coveredRowIds`);
    for (const rowId of entry.coveredRowIds) {
      if (!rowIds.has(rowId)) throw new Error(`${entry.id}: unknown covered row ID ${rowId}`);
    }
    if (!/^[0-9a-f]{40}$/.test(entry.commit)) throw new Error(`${entry.id}: commit must be a full Git SHA`);
    if (entry.commit !== commit) throw new Error(`${entry.id}: evidence commit ${entry.commit} differs from current commit ${commit}`);
    if (!nonEmpty(entry.platform)) throw new Error(`${entry.id}: platform is required`);
    validateRepositoryPath(entry.artifactPath, `${entry.id}: artifactPath`);
  }

  for (const contract of catalog.replacementContracts) {
    if (!nonEmpty(contract.id)) throw new Error("Replacement contract ID must be non-empty");
    if (!nonEmpty(contract.target)) throw new Error(`${contract.id}: replacement target is required`);
    if (!nonEmpty(contract.rationale)) throw new Error(`${contract.id}: replacement rationale is required`);
  }

  for (const gap of catalog.acceptedGaps) {
    if (!nonEmpty(gap.id)) throw new Error("Accepted-gap ID must be non-empty");
    if (gap.decision !== "accepted_gap") throw new Error(`${gap.id}: decision must be accepted_gap`);
    if (!nonEmpty(gap.rationale)) throw new Error(`${gap.id}: accepted-gap rationale is required`);
  }
}

function validateOverrides(mapping: Mapping, catalog: EvidenceCatalog, rowIds: Set<string>) {
  const evidenceById = new Map(catalog.evidence.map((entry) => [entry.id, entry]));
  const replacementIds = new Set(catalog.replacementContracts.map((entry) => entry.id));
  const acceptedGapIds = new Set(catalog.acceptedGaps.map((entry) => entry.id));

  for (const [rowId, override] of Object.entries(mapping.rowOverrides)) {
    if (!rowIds.has(rowId)) throw new Error(`Unknown parity row override: ${rowId}`);
    if (!override || typeof override !== "object") throw new Error(`${rowId}: override must be an object`);
    if (!statusSet.has(override.status)) throw new Error(`${rowId}: unknown status ${String(override.status)}`);
    if (!nonEmpty(override.rationale)) throw new Error(`${rowId}: override rationale is required`);
    if (override.taskIds !== undefined && !Array.isArray(override.taskIds)) throw new Error(`${rowId}: taskIds must be an array`);
    if (override.evidence !== undefined && !Array.isArray(override.evidence)) throw new Error(`${rowId}: evidence must be an array`);
    unique(override.taskIds ?? [], `${rowId}: taskIds`);
    unique(override.evidence ?? [], `${rowId}: evidence`);

    for (const evidenceId of override.evidence ?? []) {
      const evidence = evidenceById.get(evidenceId);
      if (!evidence) throw new Error(`${rowId}: unknown evidence ID ${evidenceId}`);
      if (!evidence.coveredRowIds.includes(rowId)) throw new Error(`${rowId}: evidence ${evidenceId} does not cover this row`);
    }

    if (override.status === "verified" && (override.evidence?.length ?? 0) === 0) {
      throw new Error(`${rowId}: verified rows require executable evidence`);
    }
    if (override.status === "replaced") {
      if ((override.replacementContractIds?.length ?? 0) === 0) {
        throw new Error(`${rowId}: replaced rows require replacement contract IDs`);
      }
      unique(override.replacementContractIds ?? [], `${rowId}: replacementContractIds`);
      for (const replacementId of override.replacementContractIds ?? []) {
        if (!replacementIds.has(replacementId)) throw new Error(`${rowId}: unknown replacement contract ID ${replacementId}`);
      }
      if ((override.evidence?.length ?? 0) === 0) throw new Error(`${rowId}: replaced rows require executable evidence`);
    }
    if (override.status === "accepted_gap") {
      if (!nonEmpty(override.acceptedGapId) || !acceptedGapIds.has(override.acceptedGapId)) {
        throw new Error(`${rowId}: accepted_gap rows require a cataloged accepted-gap decision`);
      }
      if ((override.taskIds?.length ?? 0) > 0) throw new Error(`${rowId}: accepted_gap rows cannot have implementation tasks`);
    }
  }
}

function runSelfTest() {
  const commit = "a".repeat(40);
  const rowIds = new Set(["ROW:1"]);
  const catalog: EvidenceCatalog = {
    schemaVersion: 1,
    evidence: [{
      id: "EVIDENCE-001",
      command: "bun scripts/generate-parity-ledger.mts --self-test",
      testName: "QA-005 evidence validation self-test",
      coveredRowIds: ["ROW:1"],
      commit,
      platform: "local",
      artifactPath: "scripts/generate-parity-ledger.mts",
    }],
    replacementContracts: [{ id: "REPLACEMENT-001", target: "REST contract", rationale: "Supersedes the legacy action." }],
    acceptedGaps: [{ id: "GAP-001", decision: "accepted_gap", rationale: "Reviewed out of scope." }],
  };
  const mapping = (override: Partial<RowOverride>): Mapping => ({
    schemaVersion: 2,
    reviewedBaseline: "docs/parity.md",
    catalogSnapshot: null,
    evidenceCatalog: "docs/status/evidence/catalog.json",
    defaultTaskIds: [],
    surfaceTaskIds: {},
    areaTaskIds: {},
    rowOverrides: { "ROW:1": { status: "verified", rationale: "Verified by focused test.", evidence: ["EVIDENCE-001"], ...override } },
  });
  const rejects = (name: string, action: () => void, expected: RegExp) => {
    try {
      action();
    } catch (error) {
      if (expected.test(String(error))) return;
      throw new Error(`${name}: unexpected error: ${String(error)}`);
    }
    throw new Error(`${name}: invalid fixture was accepted`);
  };

  validateCatalog(catalog, rowIds, commit);
  validateOverrides(mapping({}), catalog, rowIds);
  validateOverrides(mapping({ status: "replaced", replacementContractIds: ["REPLACEMENT-001"] }), catalog, rowIds);
  validateOverrides(mapping({ status: "accepted_gap", evidence: [], acceptedGapId: "GAP-001" }), catalog, rowIds);
  rejects("unknown status", () => validateOverrides(mapping({ status: "unknown" as RowStatus }), catalog, rowIds), /unknown status/);
  rejects("unknown evidence", () => validateOverrides(mapping({ evidence: ["EVIDENCE-UNKNOWN"] }), catalog, rowIds), /unknown evidence ID/);
  rejects("missing rationale", () => validateOverrides(mapping({ rationale: "" }), catalog, rowIds), /rationale is required/);
  rejects("missing replacement target", () => validateOverrides(mapping({ status: "replaced", replacementContractIds: [], evidence: ["EVIDENCE-001"] }), catalog, rowIds), /replacement contract IDs/);
  rejects("unknown replacement target", () => validateOverrides(mapping({ status: "replaced", replacementContractIds: ["REPLACEMENT-UNKNOWN"], evidence: ["EVIDENCE-001"] }), catalog, rowIds), /unknown replacement contract ID/);
  rejects("missing replacement rationale", () => validateCatalog({ ...catalog, replacementContracts: [{ ...catalog.replacementContracts[0], rationale: "" }] }, rowIds, commit), /replacement rationale is required/);
  rejects("accepted gap without decision", () => validateOverrides(mapping({ status: "accepted_gap", evidence: [], acceptedGapId: undefined }), catalog, rowIds), /accepted-gap decision/);
  rejects("foreign commit", () => validateCatalog({ ...catalog, evidence: [{ ...catalog.evidence[0], commit: "b".repeat(40) }] }, rowIds, commit), /differs from current commit/);
  console.log("Evidence validation self-test passed: 8 rejection paths and valid decision fixtures");
}

async function main() {
  const text = await Bun.file(parityPath).text();
  const mapping = (await Bun.file(mappingPath).json()) as Mapping;
  const scope = (await Bun.file(resolve(root, "docs/status/audit-scope.json")).json()) as AuditScope;
  if (mapping.schemaVersion !== 2) throw new Error("Parity mapping schemaVersion must be 2");
  if (mapping.reviewedBaseline !== scope.legacyBaseline.inventory) throw new Error("Parity mapping reviewedBaseline differs from audit scope");
  validateRepositoryPath(mapping.evidenceCatalog, "evidenceCatalog");

  const inventorySha256 = new Bun.CryptoHasher("sha256").update(text).digest("hex");
  if (inventorySha256 !== scope.legacyBaseline.inventorySha256) {
    throw new Error("docs/parity.md differs from the pinned audit baseline digest");
  }
  let surface = "";
  const declaredSurfaceCounts: Record<string, number> = {};
  const parsedRows: ParsedRow[] = [];

  for (const [index, line] of text.split("\n").entries()) {
    const heading = line.match(/^## (.+) \((\d+)\)$/);
    if (heading) {
      surface = surfaceByHeading[heading[1]] ?? "";
      if (!surface) throw new Error(`Unknown parity section at line ${index + 1}: ${heading[1]}`);
      declaredSurfaceCounts[surface] = Number(heading[2]);
      continue;
    }
    if (!line.startsWith("| `")) continue;
    if (!surface) throw new Error(`Parity row before a known section at line ${index + 1}`);
    const match = line.match(/^\| `([^`]+)` \| (.+) \|$/);
    if (!match) throw new Error(`Malformed parity row at line ${index + 1}`);
    const fields = match[2].split(" | ");
    if (fields.length !== 4) throw new Error(`Expected four parity fields at line ${index + 1}, got ${fields.length}`);
    const [area, description, access, legacyStatus] = fields;
    if (legacyStatus !== "MISSING") throw new Error(`Unexpected legacy status at line ${index + 1}: ${legacyStatus}`);
    if (!area.match(/^(\d+):/)?.[1]) throw new Error(`Missing numbered area at line ${index + 1}: ${area}`);
    parsedRows.push({ id: match[1], surface, area, description, access });
  }

  if (parsedRows.length !== 952) throw new Error(`Expected 952 parity rows, found ${parsedRows.length}`);
  if (parsedRows.length !== scope.legacyBaseline.rowCount) throw new Error("Parity row count differs from the audit baseline");
  const rowIds = new Set(parsedRows.map((row) => row.id));
  if (rowIds.size !== parsedRows.length) throw new Error("Parity row IDs must be unique");

  const catalogPath = resolve(root, mapping.evidenceCatalog);
  if (!(await Bun.file(catalogPath).exists())) throw new Error(`Missing evidence catalog: ${mapping.evidenceCatalog}`);
  const catalog = (await Bun.file(catalogPath).json()) as EvidenceCatalog;
  // Contract drift compares the committed snapshot. Release mode additionally
  // requires evidence for HEAD and must never use this structural check alone.
  const snapshot = process.argv.includes("--snapshot");
  if (snapshot && (!process.argv.includes("--check") || !mapping.catalogSnapshot))
    throw new Error("Snapshot checks require --check and an explicitly pinned catalog");
  validateCatalog(catalog, rowIds, snapshot ? mapping.catalogSnapshot! : currentCommit());
  if (snapshot) console.log("Checking historical catalog structure only: " + mapping.catalogSnapshot);
  validateOverrides(mapping, catalog, rowIds);

  const rows = parsedRows.map((row) => {
    const areaNumber = row.area.match(/^(\d+):/)?.[1] as string;
    const override = mapping.rowOverrides[row.id];
    const status = override?.status ?? "missing";
    const taskIds = status === "accepted_gap" ? [] : uniqueSorted([
      ...mapping.defaultTaskIds,
      ...(mapping.surfaceTaskIds[row.surface] ?? []),
      ...(mapping.areaTaskIds[areaNumber] ?? []),
      ...(override?.taskIds ?? []),
    ]);
    return {
      ...row,
      planning: classify(row),
      status,
      statusReason: override?.rationale ?? defaultStatusReason,
      taskIds,
      evidence: uniqueSorted(override?.evidence ?? []),
      ...(override?.replacementContractIds ? { replacementContractIds: uniqueSorted(override.replacementContractIds) } : {}),
      ...(override?.acceptedGapId ? { acceptedGapId: override.acceptedGapId } : {}),
    };
  });

  const surfaceCounts = Object.fromEntries(Object.keys(declaredSurfaceCounts).map((key) => [
    key,
    rows.filter((row) => row.surface === key).length,
  ]));
  for (const [key, expected] of Object.entries(declaredSurfaceCounts)) {
    if (surfaceCounts[key] !== expected) throw new Error(`${key}: heading declares ${expected}, parsed ${surfaceCounts[key]}`);
  }

  const statusCounts = Object.fromEntries(statuses.map((status) => [status, rows.filter((row) => row.status === status).length]));
  const ledger = {
    schemaVersion: 1,
    baseline: {
      source: scope.legacyBaseline.inventory,
      requestedTag: scope.legacyBaseline.requestedTag,
      resolvedCommit: scope.legacyBaseline.resolvedCommit,
      inventorySha256: scope.legacyBaseline.inventorySha256,
      rowCount: rows.length,
      catalogSnapshot: mapping.catalogSnapshot,
    },
    statusDefinitions: {
      missing: "No current implementation mapping or verification is established.",
      implemented_unverified: "A reviewed catalog maps an implementation, but focused behavioral evidence is absent.",
      verified: "Focused current-branch evidence verifies the legacy contract.",
      replaced: "A reviewed replacement contract and migration decision supersede the legacy contract.",
      accepted_gap: "An explicit reviewed scope decision accepts that this legacy contract will not be implemented.",
    },
    summary: { total: rows.length, statuses: statusCounts, surfaces: surfaceCounts },
    rows,
  };
  const rendered = `${JSON.stringify(ledger, null, 2)}\n`;

  if (process.argv.includes("--check")) {
    if (!(await Bun.file(outputPath).exists())) throw new Error(`Missing generated ledger: ${outputPath}`);
    const current = await Bun.file(outputPath).text();
    if (current !== rendered) throw new Error("docs/status/parity-ledger.json is stale; run bun scripts/generate-parity-ledger.mts");
    console.log(`Parity ledger is current: ${rows.length} rows (${statusCounts.missing} missing)`);
  } else {
    await Bun.write(outputPath, rendered);
    console.log(`Wrote docs/status/parity-ledger.json: ${rows.length} rows (${statusCounts.missing} missing)`);
  }
}

if (process.argv.includes("--self-test")) runSelfTest();
else await main();

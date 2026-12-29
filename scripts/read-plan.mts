import extraLinks from "./legacy-plan-links.json";

export type Task = { id: string; dependsOn: string[]; phase: number | string; status?: string };
type Feature = { feature: string; status: string };
const areas = ["Auth", "Authorization and security", "Error handling", "Testing", "CI/CD",
  "Observability", "Docs and maintenance", "Repository hygiene"];

function requireValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const text = (v: unknown) => typeof v === "string" && v.trim().length > 0;
export function readPlan(input: any): Task[] {
  const current = Array.isArray(input);
  const rows = current ? input : input?.tasks;
  requireValid(Array.isArray(rows) && rows.length && (current || input.schemaVersion === 1),
    "Expected a nonempty task array or versioned plan");
  const ids = new Set<string>();
  const created = new Set<string>();
  return rows.map((row, i) => {
    const { id, phase } = row;
    requireValid(text(id) && !ids.has(id), "Invalid or duplicate task " + id);
    const deps = current ? row.depends_on : row.dependsOn;
    requireValid(Array.isArray(deps) && new Set(deps).size === deps.length &&
      deps.every(d => ids.has(d)), id + " has unknown, duplicate or forward dependencies");
    if (current) {
      requireValid(id === "T" + String(i + 1).padStart(3, "0") &&
        ((Number.isInteger(phase) && phase >= 1 && phase <= 8) || /^L(?:8|9|10|11)$/.test(phase)) &&
        [row.title, row.app, row.source_feature].every(text) &&
        ["feature", "fix", "chore", "test", "infra"].includes(row.type) &&
        ["S", "M", "L"].includes(row.estimate) &&
        Array.isArray(row.acceptance_criteria) && row.acceptance_criteria.length &&
        row.acceptance_criteria.every(text) && Array.isArray(row.files) && row.files.length &&
        !("status" in row), "Invalid task fields for " + id);
      const paths = new Set<string>();
      for (const { action, path } of row.files) {
        requireValid(["create", "modify"].includes(action) && text(path) &&
          !/[\\:]/.test(path) && !path.split("/").some((p: string) => ["", ".", ".."].includes(p)) &&
          !paths.has(path), id + " has invalid file action or path");
        paths.add(path);
        if (action === "create") {
          requireValid(!created.has(path), "Multiple creators for " + path);
          created.add(path);
        }
      }
    }
    ids.add(id);
    return { id, phase, dependsOn: deps, status: current ? undefined : row.status };
  });
}

// Ledger references predate the task array. Resolve by audited names, plus
// IDs without a corresponding open feature.
export function checkLinks(rows: any[], audit: Feature[], coverage: Record<string, string[]>,
  gapIds: string[], ledgerIds: string[]) {
  const links = new Map<string, Set<string>>();
  const required = new Set([...gapIds, ...areas.map(area => "inferred " + area)]);
  const taskIds = new Set(rows.map(t => t.id));
  for (const row of rows) {
    for (const source of row.source_feature.split(" | ")) {
      const match = /^F(\d{3}) (.+)$/.exec(source);
      if (match) {
        const feature = audit[Number(match[1]) - 1]?.feature;
        requireValid(feature === match[2], row.id + " has a stale audit reference " + source);
        if (!links.has(feature)) links.set(feature, new Set());
        links.get(feature)!.add(row.id);
      } else {
        requireValid(gapIds.includes(source) || areas.some(a => source === "inferred " + a),
          row.id + " has an unknown gap " + source);
        required.delete(source);
      }
    }
  }
  requireValid(!required.size, "Missing gaps " + [...required].join(", "));
  for (const r of audit) {
    if (["Partial", "Pending", "Broken"].includes(r.status))
      requireValid(links.has(r.feature), "Unplanned feature " + r.feature);
  }
  for (const id of new Set(ledgerIds)) {
    const tasks = (extraLinks as Record<string, string[]>)[id] ??
      coverage[id]?.flatMap(name => [...(links.get(name) ?? [])]);
    requireValid(tasks?.length && tasks.every(t => taskIds.has(t)), "Unresolved historical task " + id);
  }
}

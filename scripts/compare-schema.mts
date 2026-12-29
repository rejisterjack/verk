// Check only the pinned reference grammar. Do not run Prisma or touch a user DB.
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { baseline } from "../docs/status/parity-ledger.json";

const input = execFileSync("git", ["show", baseline.resolvedCommit + ":prisma/schema.prisma"],
  { encoding: "utf8", cwd: import.meta.dir }).replace(/\/\/.*$/gm, "");
function blocks(kind: string) {
  return new Map([...input.matchAll(new RegExp("^" + kind + " (\\w+) \\{([\\s\\S]*?)\\n}", "gm"))]
    .map(m => [m[1], m[2]]));
}
const models = blocks("model");
const enums = blocks("enum");
if (models.size !== 139 || enums.size !== 27) throw new Error("Unexpected reference schema");
const types = new Map([["DateTime", "INTEGER"], ["Int", "INTEGER"], ["Boolean", "INTEGER"],
  ["Float", "REAL"], ["Json", "TEXT"], ["String", "TEXT"], ['Unsupported("tsvector")', "TEXT"],
  ['Unsupported("vector(1536)")', "TEXT"]]);

// Keep the PostgreSQL check on the same pinned grammar as the historical
// SQLite comparison. These are persisted fields, excluding Prisma relations.
export function referenceColumns() {
  const columns: Array<{table: string; name: string; type: string; required: boolean}> = [];
  for (const [table, body] of models) {
    for (const line of body.split("\n").map(s => s.trim()).filter(Boolean)) {
      if (line.startsWith("@@")) continue;
      const field = /^(\w+)\s+(\S+)/.exec(line);
      if (!field) throw new Error("Unsupported declaration in " + table + " " + line);
      const [, name, shape] = field;
      const base = shape.replace(/\?$|\[\]$/, "");
      if (models.has(base)) continue;
      const stored = enums.has(base) || shape.endsWith("[]") ? "TEXT" : types.get(base);
      if (!stored) throw new Error("Unsupported type " + base);
      // Recurrence uses a native PostgreSQL boolean. Other migrated flags
      // retain the integer representation used by the service queries.
      const nativeFlag = table === "RecurringIssue" && name === "paused" && base === "Boolean";
      const type = nativeFlag ? "boolean" : stored === "INTEGER" ? "bigint" : stored === "REAL" ? "double precision" : "text";
      columns.push({table, name, type, required: !shape.endsWith("?")});
    }
  }
  return columns;
}

function expectedDefault(raw: string | undefined) {
  if (!raw || raw === "cuid()" || raw.startsWith("dbgenerated(")) return null; // application-issued IDs
  if (raw === "now()") return "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
  if (raw === "true") return "1";
  if (raw === "false") return "0";
  if (/^-?\d+$/.test(raw)) return raw;
  return "'" + (raw.startsWith('"') ? JSON.parse(raw) : raw).replaceAll("'", "''") + "'";
}

// These raw checks are absent from Prisma's model declarations. The last
// migration for each named constraint defines the pinned behavior.
export const targetChecks: Record<string, string[]> = {
  DocumentLink: ["projectId", "initiativeId", "issueId", "milestoneId", "phaseId"],
  PhaseRequirement: ["issueId", "milestoneId", "documentId", "dependsOnPhaseId", "approverId", "type=EVIDENCE"],
  PlanningSubscription: ["projectId", "initiativeId"],
};

export function referenceRawSql() {
  const sql = execFileSync("git", ["grep", "-h", "-E", ".", baseline.resolvedCommit, "--",
    "prisma/migrations/*/migration.sql"], {encoding:"utf8", cwd:resolve(import.meta.dir, "..")})
    .replace(/--.*$/gm, "");
  const indexes = [...sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\b[^;]+;/gi)].map(m => m[0]);
  if (indexes.length !== 346) throw new Error("Unexpected reference migration inventory");
  const partial = indexes.filter(stmt => /\bWHERE\b/i.test(stmt));
  if (partial.length) throw new Error("Unmapped partial indexes " + partial.join(", "));
  const checks = new Set([...sql.matchAll(/CONSTRAINT "(\w+)"\s+CHECK\b/gi)].map(m => m[1]));
  if (checks.size !== 4 || !["DocumentLink_target_check","PhaseRequirement_target_check",
    "PlanningSubscription_one_target","ProjectDependency_not_self"].every(k=>checks.has(k))) {
    throw new Error("Unmapped reference checks");
  }
  return {indexes:indexes.length, partial:partial.length, checks:checks.size};
}

// Run the same SQL against an in-memory legacy schema and the disposable
// PostgreSQL catalog. Constraint errors must have the expected class.
export const behaviorProbes = [
  { sql: `INSERT INTO "User"(id,email,"updatedAt") VALUES ('u','u@example.test',1)` },
  { sql: `INSERT INTO "Workspace"(id,name,slug,"updatedAt") VALUES ('w','Demo','demo',1)` },
  { sql: `INSERT INTO "WorkspaceMember"(id,"workspaceId","userId",role) VALUES ('bad-role','w','u','BAD')`, error:"23514", sqlite:"CHECK" },
  { sql: `INSERT INTO "WorkspaceMember"(id,"workspaceId","userId") VALUES ('absent-user','w','absent')`, error:"23503", sqlite:"FOREIGN KEY" },
  { sql: `INSERT INTO "WorkspaceMember"(id,"workspaceId","userId") VALUES ('m','w','u')` },
  { sql: `INSERT INTO "WorkspaceMember"(id,"workspaceId","userId") VALUES ('m2','w','u')`, error:"23505", sqlite:"UNIQUE" },
  { sql: `UPDATE "Workspace" SET id='renamed' WHERE id='w'` },
  { sql: `SELECT count(*) AS n FROM "WorkspaceMember" WHERE "workspaceId"='renamed' AND role='MEMBER'`, count:1 },
  { sql: `DELETE FROM "Workspace" WHERE id='renamed'` },
  { sql: `SELECT count(*) AS n FROM "WorkspaceMember"`, count:0 },
];

export function compare(migrations: string[]) {
  const inventory = {
    indexes: [] as {name:string;fields:string;unique:boolean}[],
    relations: [] as {name:string;from:string;to:string;base:string;remove:string}[],
    defaults: new Map<string,string|null>(),
    enums: new Map<string,string[]>(),
    primary: new Map<string,string>(),
  };
  const db = new Database(":memory:");
  const problems: string[] = [];
  const stats = { models: models.size, columns: 0, indexes: 0, relations: 0, enumChecks: 0 };
  function expect(key: string, actual: unknown, wanted: unknown) {
    if (JSON.stringify(actual) !== JSON.stringify(wanted))
      problems.push(key + " expected " + JSON.stringify(wanted) + " got " + JSON.stringify(actual));
  }
  try {
    db.exec("PRAGMA foreign_keys=ON");
    for (const sql of migrations) db.exec(sql);
    for (const [name, body] of models) {
      const ddl = db.query("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name) as { sql: string } | null;
      if (!ddl) { problems.push("Missing model " + name); continue; }
      const cols = db.query("SELECT * FROM pragma_table_info(?) ORDER BY pk").all(name) as
        { name: string; pk: number; type: string; notnull: number; dflt_value: string | null }[];
      const fks = db.query("SELECT * FROM pragma_foreign_key_list(?)").all(name) as
        { id: number; seq: number; from: string; table: string; to: string; on_update: string; on_delete: string }[];
      const indexes = db.query("SELECT name, [unique] AS uq FROM pragma_index_list(?) WHERE partial=0").all(name) as
        { name: string; uq: number }[];
      const available = indexes.map(idx => ({
        unique: Boolean(idx.uq),
        fields: (db.query("SELECT name FROM pragma_index_info(?) ORDER BY seqno").all(idx.name) as {name:string}[])
          .map(c => c.name).join(","),
      }));
      function index(fields: string, unique: boolean) {
        inventory.indexes.push({name,fields,unique});
        stats.indexes++;
        expect(name + " index " + fields, available.some(i => i.unique === unique && i.fields === fields), true);
      }
      const pk: string[] = [];
      for (const line of body.split("\n").map(s => s.trim()).filter(Boolean)) {
        const constraint = /^@@(index|unique|id)\(\[([^\]]+)\]/.exec(line);
        if (constraint) {
          const keys = constraint[2].split(",").map(k => k.trim().split("(")[0]);
          if (constraint[1] === "id") pk.push(...keys);
          else index(keys.join(","), constraint[1] === "unique");
          continue;
        }
        const field = /^(\w+)\s+(\S+)(.*)$/.exec(line);
        if (!field) throw new Error("Unsupported declaration in " + name + " " + line);
        const [, id, shape, attrs] = field;
        const base = shape.replace(/\?$|\[\]$/, "");
        if (models.has(base)) {
          const relation = /fields:\s*\[([\w, ]+)\],\s*references:\s*\[([\w, ]+)\]/.exec(attrs);
          if (!relation) {
            if (attrs.includes("fields:")) throw new Error("Unsupported foreign key " + name + "." + id);
            continue;
          }
          stats.relations++;
          const action = /onDelete:\s*(\w+)/.exec(attrs)?.[1] ?? (shape.endsWith("?") ? "SetNull" : "Restrict");
          const from = relation[1].replaceAll(" ", "");
          const to = relation[2].replaceAll(" ", "");
          const remove = action.replace(/([a-z])([A-Z])/g,"$1 $2").toUpperCase();
          inventory.relations.push({name,from,to,base,remove});
          const found = fks.some(key => {
            if (key.seq || key.table !== base || key.on_update !== "CASCADE" || key.on_delete !== remove) return false;
            const group = fks.filter(f => f.id === key.id).sort((a, b) => a.seq - b.seq);
            return group.map(f => f.from).join(",") === from && group.map(f => f.to).join(",") === to;
          });
          expect(name + "." + id + " foreign key " + from + " -> " + base + "." + to + " " + remove, found, true);
          continue;
        }
        stats.columns++;
        const col = cols.find(c => c.name === id);
        const kind = enums.has(base) || shape.endsWith("[]") ? "TEXT" : types.get(base);
        if (!kind) throw new Error("Unsupported type " + base);
        const key = name + "." + id;
        expect(key + " type", col?.type, kind);
        expect(key + " required", col?.notnull, Number(!shape.endsWith("?")));
        const def = /@default\((.+?)\)(?=\s+@|$)/.exec(attrs)?.[1];
        inventory.defaults.set(key,expectedDefault(def));
        expect(key + " default", col?.dflt_value, expectedDefault(def));
        if (attrs.includes("@id")) pk.push(id);
        if (attrs.includes("@unique")) index(id, true);
        if (enums.has(base) && !shape.endsWith("[]")) {
          inventory.enums.set(key,enums.get(base)!.trim().split(/\s+/));
          stats.enumChecks++;
          const variants = enums.get(base)!.trim().split(/\s+/).map(v => "'" + v + "'").join(", ");
          expect(key + " enum", ddl.sql.includes('CHECK ("' + id + '" IN (' + variants + '))'), true);
        }
      }
      inventory.primary.set(name,pk.join(","));
      if (name === "ProjectDependency") expect(name+" self check",ddl.sql.includes('CHECK ("projectId" <> "dependsOnId")'),true);
      if (targetChecks[name]) {
        const components = targetChecks[name].map(k => k==="type=EVIDENCE" ? "(\"type\" = 'EVIDENCE')" : '("'+k+'" IS NOT NULL)');
        expect(name+" target check", ddl.sql.includes("CHECK (("+components.join(" + ")+") = 1)"),true);
      }
      expect(name + " primary key", cols.filter(c => c.pk).map(c => c.name), pk);
    }
    for (const probe of behaviorProbes) {
      try {
        if (probe.count !== undefined) {
          const row = db.query(probe.sql).get() as {n:number};
          expect("Legacy cascade", row.n, probe.count);
        } else db.exec(probe.sql);
        if (probe.error) problems.push("Legacy accepted "+probe.sql);
      } catch (error) {
        if (!probe.sqlite || !String(error).includes(probe.sqlite)) problems.push("Legacy probe " + probe.sql + " failed with " + String(error));
      }
    }
  } finally {
    db.close();
  }
  return { stats, problems, inventory };
}

const root = resolve(import.meta.dir, "../crates/db/migrations");
export const migrations = readdirSync(root).filter(f => /^\d+_.*\.sql$/.test(f)).sort()
  .map(f => readFileSync(resolve(root, f), "utf8"));
if (import.meta.main) {
  const { stats, problems } = compare(migrations);
  console.log(stats);
  if (problems.length) {
    console.error("Schema differences", problems.length, problems.slice(0, 30));
    process.exit(1);
  }
}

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

function expectedDefault(raw: string | undefined) {
  if (!raw || raw === "cuid()" || raw.startsWith("dbgenerated(")) return null; // application-issued IDs
  if (raw === "now()") return "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
  if (raw === "true") return "1";
  if (raw === "false") return "0";
  if (/^-?\d+$/.test(raw)) return raw;
  return "'" + (raw.startsWith('"') ? JSON.parse(raw) : raw).replaceAll("'", "''") + "'";
}

export function compare(migrations: string[]) {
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
        expect(key + " default", col?.dflt_value, expectedDefault(def));
        if (attrs.includes("@id")) pk.push(id);
        if (attrs.includes("@unique")) index(id, true);
        if (enums.has(base) && !shape.endsWith("[]")) {
          stats.enumChecks++;
          const variants = enums.get(base)!.trim().split(/\s+/).map(v => "'" + v + "'").join(", ");
          expect(key + " enum", ddl.sql.includes('CHECK ("' + id + '" IN (' + variants + '))'), true);
        }
      }
      expect(name + " primary key", cols.filter(c => c.pk).map(c => c.name), pk);
    }
  } finally {
    db.close();
  }
  return { stats, problems };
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

// Read source blobs only. Never check out or execute the old app or extract its data.
import { execFileSync } from "node:child_process";
import ledger from "../docs/status/parity-ledger.json";

const { requestedTag, resolvedCommit } = ledger.baseline;
const git = (args: string[], input?: string) => execFileSync("git", args, {
  cwd: import.meta.dir, input, maxBuffer: 64 * 1024 * 1024,
});
const tag = git(["rev-parse", "--verify", "refs/tags/" + requestedTag + "^{commit}"]).toString().trim();
if (tag !== resolvedCommit) throw new Error("Reference commit mismatch");
const paths = git(["ls-tree", "--full-tree", "-r", "--name-only", tag]).toString().split("\n")
  .filter(p => /^app\/(?:.*\/)?(?:route\.ts|page\.tsx)$|^lib\/(?:actions|services|mcp|graphql)\/.*\.ts$/.test(p));
const stream = git(["cat-file", "--batch"], paths.map(p => tag + ":" + p + "\n").join(""));
let offset = 0;
const blobs = new Map<string, string>();
for (const path of paths) {
  const end = stream.indexOf(10, offset);
  const header = stream.toString("ascii", offset, end).match(/^([a-f0-9]+) blob (\d+)$/);
  if (!header) throw new Error("Missing reference blob " + path);
  offset = end + 1 + Number(header[2]);
  blobs.set(path, stream.toString("utf8", end + 1, offset));
  offset++;
}

const sources = new Map<string, string>();
const record = (id: string, path: string, index: number) => {
  const line = blobs.get(path)!.slice(0, index).split("\n").length;
  const source = path + ":" + line;
  if (sources.has(id)) throw new Error("Duplicate declaration " + id + " at " + source);
  sources.set(id, source);
};
for (const [path, source] of blobs) {
  if (path.startsWith("app/")) {
    const url = "/" + path.split("/").slice(1, -1).filter(s => !s.startsWith("(")).join("/");
    if (path.endsWith("page.tsx")) record("PAGE:" + url, path, 0);
    else for (const statement of source.matchAll(/^export (?:(?:const )?\{[^}]+\}|[^\n{]+)/gm)) {
      for (const verb of statement[0].matchAll(/\b(GET|POST|HEAD|OPTIONS|PUT|PATCH|DELETE)\b/g))
        record("API:" + verb[1] + ":" + url, path, statement.index);
    }
  } else if (path.startsWith("lib/actions/")) {
    for (const match of source.matchAll(/^export async function (\w+)\(/gm))
      record("ACTION:" + path.slice(12, -3) + "#" + match[1], path, match.index);
  } else if (path.startsWith("lib/mcp/tools/")) {
    const linear = path.endsWith("/linear.ts");
    for (const match of source.matchAll(/server\.registerTool\(\s*"(\w+)"/g))
      record((linear ? "MCP-LINEAR:" : "MCP:") + match[1], path, match.index);
    if (linear) {
      for (const match of source.matchAll(/^\s*\["((?:list|get)_\w+)",\s*"\w+"\]/gm))
        record("MCP-LINEAR:" + match[1], path, match.index);
      for (const match of source.matchAll(/"((?:retire|restore)_issue_label)"/g))
        record("MCP-LINEAR:" + match[1], path, match.index);
    }
  } else if (/^lib\/graphql\/(linear\/)?schema.ts$/.test(path)) {
    const surface = path.includes("/linear/") ? "GQL-LINEAR:" : "GQL-TEAM:";
    for (const block of source.matchAll(/type (Query|Mutation) \{([\s\S]*?)\n\s*\}/g)) {
      const fields = block[0].replace(/"""[\s\S]*?"""|\([^)]*\)/g, s => " ".repeat(s.length));
      for (const field of fields.matchAll(/\b(\w+)\s*:/g))
        record(surface + block[1] + "." + field[1], path, block.index + field.index);
    }
  } else if (["lib/services/jobs.ts", "lib/services/webhooks.ts"].includes(path)) {
    const block = /export const (JOB_KINDS|WEBHOOK_EVENTS) = \[[\s\S]*?\] as const/.exec(source)!;
    for (const match of block[0].matchAll(/"([\w.]+)"/g))
      record((block[1] === "JOB_KINDS" ? "JOB:" : "WEBHOOK:") + match[1], path, block.index + match.index);
  }
}

// Domain events have no closed enum in the reference. Identify literal witnesses
// in service modules and report these separately from exported declarations.
const expected = new Set(ledger.rows.map(row => row.id));
for (const [path, source] of blobs) {
  if (!path.startsWith("lib/services/") || path.endsWith("/webhooks.ts")) continue;
  for (const branch of source.matchAll(/type: .(knowledge\.review\.)\$\{status === "APPROVED" \? "(\w+)" : "(\w+)"\}/g)) {
    for (const result of branch.slice(2)) record("EVENT:" + branch[1] + result, path, branch.index);
  }
  for (const value of source.matchAll(/"([a-zA-Z]+\.[\w.]+)"/g)) {
    const id = "EVENT:" + value[1];
    if (expected.has(id) && !sources.has(id)) record(id, path, value.index);
  }
}

const absent = [...expected].filter(id => !sources.has(id));
const extra = [...sources.keys()].filter(id => !expected.has(id));
if (absent.length || extra.length) {
  console.error("Unmatched", absent.length, absent.slice(0, 24));
  console.error("Additional", extra.length, extra.slice(0, 24));
  process.exit(1);
}
if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ tag, sources: Object.fromEntries(sources) }, null, 2));
} else {
  console.log("Reference source inventory matched " + sources.size + " rows at " + tag);
}

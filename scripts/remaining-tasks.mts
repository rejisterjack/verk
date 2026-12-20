/**
 * The execution task list of the remaining Linear-replacement work, rendered from the work
 * register — and the one way to edit that register's execution columns.
 *
 *   bun scripts/remaining-tasks.mts render
 *   bun scripts/remaining-tasks.mts set <ID>[,<ID>...] --state <state> [--changeset <text>] [--evidence <text>]
 *
 * `docs/linear-remaining-work.csv` is the register: one row per unresolved tracker row (495 on
 * 2026-12-20), each assigned to exactly one package. `docs/linear-remaining-tasks.md` is this
 * script's rendering of it in execution order, so the list a person follows cannot drift from
 * the register. `tests/unit/remaining-tasks.test.ts` fails the unit gate when the two disagree,
 * when a state is outside the vocabulary, or when a row names a package or prerequisite that
 * does not exist.
 *
 * The register keeps the tracker's original status, owner, proof and constraints. Only
 * "Execution state", "Changeset or artifact" and "Evidence reference" are editable here. A row
 * is `Implemented` when its code, callers, recovery paths and deployment configuration exist;
 * the tracker row itself becomes `done` only when its named proof is recorded in the final phase.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CSV = path.join(process.cwd(), "docs", "linear-remaining-work.csv");
export const TASKS = path.join(process.cwd(), "docs", "linear-remaining-tasks.md");

/** Every state a register row can be in. */
export const STATES = [
  "Unassessed",
  "In progress",
  "Partially implemented",
  "Implemented",
  "Dependency recorded",
  "Deferred to final verification",
  "Awaiting authorization",
] as const;
export type State = (typeof STATES)[number];

const FIELDS = [
  ["Tracker key", "key"],
  ["Source ID", "id"],
  ["Requirement", "requirement"],
  ["Original status", "original"],
  ["Source note or dependency", "note"],
  ["Workstream", "workstream"],
  ["Package", "package"],
  ["Package title", "title"],
  ["Priority", "priority"],
  ["Row owner", "owner"],
  ["Package lead", "lead"],
  ["Prerequisites", "prerequisites"],
  ["Next action", "action"],
  ["Expected result", "result"],
  ["Primary evidence stage", "stage"],
  ["Required proof", "proof"],
  ["Tracker reference", "reference"],
  ["Execution state", "state"],
  ["Changeset or artifact", "changeset"],
  ["Evidence reference", "evidence"],
] as const;

export type Row = Record<(typeof FIELDS)[number][1], string>;

const EDITABLE = new Set(["state", "changeset", "evidence"]);

export type Register = {
  /** The file exactly as read, so a rewrite can prove it changes only what it names. */
  text: string;
  rows: Row[];
};

/** A small RFC 4180 reader: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const table: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;

    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      table.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") field += char;
  }
  if (field !== "" || row.length) {
    row.push(field);
    table.push(row);
  }
  return table;
}

/** The register's own convention: a byte-order mark, every field quoted, LF, a final newline. */
export function serializeCsv(table: string[][]): string {
  const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;

  return `\uFEFF${table.map((row) => row.map(cell).join(",")).join("\n")}\n`;
}

export function loadRegister(text = readFileSync(CSV, "utf8")): Register {
  const [header, ...body] = parseCsv(text.replace(/^\uFEFF/, ""));
  const expected = FIELDS.map(([column]) => column);

  if (!header || header.join("|") !== expected.join("|"))
    throw new Error(
      `${CSV} must have exactly these columns, in this order: ${expected.join(", ")}`,
    );
  const rows = body.map(
    (cells) =>
      Object.fromEntries(
        FIELDS.map(([, key], index) => [key, cells[index] ?? ""]),
      ) as Row,
  );

  for (const row of rows)
    if (!(STATES as readonly string[]).includes(row.state))
      throw new Error(
        `${row.id}: execution state "${row.state}" is not one of ${STATES.join(", ")}`,
      );
  return { text, rows };
}

export function toTable(rows: Row[]): string[][] {
  return [
    FIELDS.map(([column]) => column),
    ...rows.map((row) => FIELDS.map(([, key]) => row[key])),
  ];
}

const number = (id: string) => Number(id.slice(1));
const rank = (id: string) => "DVR".indexOf(id[0]!) * 100 + number(id);

/** The packages a prerequisite cell names: ids, ranges (`D01-D44`) or `-` for none. */
export function prerequisites(spec: string): string[] {
  return spec.split(/\s+/).flatMap((token) => {
    const range = /^([DVR])(\d\d)[\-\u2013\u2014]([DVR])(\d\d)$/u.exec(token);

    if (!range) return /^[DVR]\d\d$/.test(token) ? [token] : [];
    const [, fromPrefix, from, toPrefix, to] = range;

    if (fromPrefix !== toPrefix) return [`${fromPrefix}${from}`, `${toPrefix}${to}`];
    return Array.from(
      { length: Number(to) - Number(from) + 1 },
      (_, index) => `${fromPrefix}${String(Number(from) + index).padStart(2, "0")}`,
    );
  });
}

/**
 * Packages in an order that satisfies every prerequisite, the lower number first when either
 * could go next. Throws on a prerequisite that names no package, or on a cycle.
 */
export function packageOrder(rows: Row[]): string[] {
  const known = new Set(rows.map((row) => row.package));
  const depends = new Map<string, Set<string>>();

  for (const row of rows) {
    const set = depends.get(row.package) ?? new Set<string>();

    for (const need of prerequisites(row.prerequisites)) {
      if (!known.has(need))
        throw new Error(`${row.package} depends on ${need}, which has no rows`);
      set.add(need);
    }
    depends.set(row.package, set);
  }

  const done = new Set<string>();
  const order: string[] = [];

  while (order.length < known.size) {
    const next = [...known]
      .filter((id) => !done.has(id) && [...(depends.get(id) ?? [])].every((need) => done.has(need)))
      .sort((a, b) => rank(a) - rank(b))[0];

    if (!next) throw new Error(`Prerequisite cycle among: ${[...known].filter((id) => !done.has(id)).join(", ")}`);
    done.add(next);
    order.push(next);
  }
  return order;
}

const count = (rows: Row[], state: string) =>
  rows.filter((row) => row.state === state).length;

const mostCommon = (values: string[]) =>
  [...new Set(values)].sort(
    (a, b) => values.filter((v) => v === b).length - values.filter((v) => v === a).length,
  )[0] ?? "";

function rowLine(row: Row, packageAction: string): string {
  const box = row.state === "Implemented" ? "x" : " ";
  const status =
    row.original === "blocked" && row.note ? `blocked: ${row.note}` : row.original;
  const parts = [`\`${status}\``, `owner ${row.owner}`, `**${row.state}**`];

  if (row.state !== "Implemented") parts.push(`proof ${row.proof} at ${row.stage}`);
  if (row.action !== packageAction) parts.push(`do: ${row.action}`);
  if (row.changeset) parts.push(`artifact: ${row.changeset}`);
  if (row.evidence) parts.push(`evidence: ${row.evidence}`);
  return `- [${box}] **${row.id}** ${row.requirement} — ${parts.join(" · ")}`;
}

/** The task list, whole. Deterministic: the same register renders the same document. */
export function render(rows: Row[]): string {
  const order = packageOrder(rows);
  const byPackage = new Map<string, Row[]>();

  for (const row of rows)
    byPackage.set(row.package, [...(byPackage.get(row.package) ?? []), row]);

  const development = rows.filter((row) => row.package.startsWith("D"));
  const verification = rows.filter((row) => row.package.startsWith("V"));
  const transition = rows.filter((row) => row.package.startsWith("R"));
  const stream = (id: string) => byPackage.get(id)![0]!.workstream;
  const streams = [...new Set(order.map(stream))].sort(
    (a, b) => Number(a.slice(0, 2)) - Number(b.slice(0, 2)),
  );
  const implemented = count(development, "Implemented");
  const partial = count(development, "Partially implemented");
  const summary = (name: string, set: Row[]) =>
    `| ${name} | ${set.length} | ${count(set, "Implemented")} | ${count(set, "Partially implemented")} | ${count(set, "In progress")} | ${count(set, "Unassessed")} | ${count(set, "Dependency recorded")} | ${count(set, "Deferred to final verification")} | ${count(set, "Awaiting authorization")} |`;

  const out: string[] = [
    "# Remaining Linear replacement work: the execution task list",
    "",
    "Generated from [linear-remaining-work.csv](linear-remaining-work.csv) by `bun scripts/remaining-tasks.mts render`. Do not edit it by hand: change the register with",
    "",
    "```sh",
    'bun scripts/remaining-tasks.mts set <ID>[,<ID>...] --state <state> [--changeset <text>] [--evidence <text>]',
    "```",
    "",
    "and the task list is rewritten with it. The register keeps the tracker's original status, owner, proof and constraints; only the execution state, the changeset and the evidence reference change here. A row is **Implemented** when its persistence, authorization, service logic, callers, recovery paths and deployment configuration exist. The tracker row becomes `done` only when its named proof is recorded in the final phase, so nothing on this list is closed by being implemented.",
    "",
    "The [execution plan](linear-remaining-development.md) explains each package; the [change register](linear-change-register.md) records each change's owner, consumers, migration, feature control and rollback.",
    "",
    "## Where it stands",
    "",
    "| Rows | Total | Implemented | Partially implemented | In progress | Unassessed | Dependency recorded | Deferred to final verification | Awaiting authorization |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    summary("Development (D01 to D45)", development),
    summary("Final verification (V01 to V05)", verification),
    summary("Production transition (R01)", transition),
    "",
    `Development rows implemented: **${implemented} of ${development.length}**${partial ? `, partially implemented: ${partial}` : ""}.`,
    "",
    "## Execution order",
    "",
    "A package is listed after everything it depends on. Work within a package starts from its first unfinished row; a row's own `do:` note replaces the package's work where they differ.",
    "",
    ...order.flatMap((id, index) => {
      const row = byPackage.get(id)![0]!;
      const needs = prerequisites(row.prerequisites);

      return [
        `${index + 1}. **${id}** · ${row.title} · ${row.priority} · lead ${row.lead} · ${byPackage.get(id)!.length} row${byPackage.get(id)!.length === 1 ? "" : "s"}${needs.length ? ` · after ${needs.join(", ")}` : ""}`,
      ];
    }),
    "",
    "---",
    "",
  ];

  for (const name of streams) {
    out.push(`## ${name}`, "");

    for (const id of order.filter((pkg) => stream(pkg) === name)) {
      const set = byPackage.get(id)!;
      const first = set[0]!;
      const action = mostCommon(set.map((row) => row.action));
      const done = count(set, "Implemented");

      out.push(
        `### ${id} · ${first.title}`,
        "",
        `**${first.priority} · lead ${first.lead} · ${set.length} row${set.length === 1 ? "" : "s"} · ${done} implemented · evidence at ${first.stage}**`,
        "",
        `Outcome: ${first.result}`,
        "",
        `Work: ${action}`,
        "",
        ...set.map((row) => rowLine(row, action)),
        "",
      );
    }
  }
  return out.join("\n");
}

export function writeTaskList(rows: Row[]): void {
  writeFileSync(TASKS, render(rows));
}

function usage(): never {
  console.info(
    [
      "usage:",
      "  bun scripts/remaining-tasks.mts render",
      "  bun scripts/remaining-tasks.mts set <ID>[,<ID>...] --state <state> [--changeset <text>] [--evidence <text>]",
      "",
      `states: ${STATES.join(" | ")}`,
    ].join("\n"),
  );
  process.exit(1);
}

function set(argv: string[]): void {
  const ids = (argv[0] ?? "").split(",").filter(Boolean);
  const flag = (name: string) => {
    const index = argv.indexOf(`--${name}`);

    return index === -1 ? undefined : argv[index + 1] ?? "";
  };
  const state = flag("state");
  const changeset = flag("changeset");
  const evidence = flag("evidence");

  if (!ids.length || (!state && changeset === undefined && evidence === undefined))
    usage();
  if (state && !(STATES as readonly string[]).includes(state)) {
    console.error(`Unknown state "${state}".`);
    usage();
  }

  const register = loadRegister();
  const before = toTable(register.rows);
  // Prove the serializer reproduces the file before touching it, so a rewrite can never
  // reformat the register.
  if (serializeCsv(before) !== register.text)
    throw new Error(
      `${CSV} is not in the register's own format (byte-order mark, every field quoted, LF). Refusing to rewrite it.`,
    );

  const next = register.rows.map((row) =>
    ids.includes(row.id)
      ? {
          ...row,
          ...(state ? { state } : {}),
          ...(changeset !== undefined ? { changeset } : {}),
          ...(evidence !== undefined ? { evidence } : {}),
        }
      : row,
  );
  const missing = ids.filter((id) => !next.some((row) => row.id === id));

  if (missing.length) throw new Error(`No row in the register for: ${missing.join(", ")}`);

  const after = toTable(next);

  before.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (cell === after[r]![c]) return;
      const column = FIELDS[c]![1];

      if (!ids.includes(before[r]![1]!) || !EDITABLE.has(column))
        throw new Error(
          `Refusing to change ${before[r]![1]} column "${FIELDS[c]![0]}": only the execution state, changeset and evidence of a named row are editable.`,
        );
    }),
  );

  writeFileSync(CSV, serializeCsv(after));
  writeTaskList(next);
  console.info(
    `${ids.length} row${ids.length === 1 ? "" : "s"} updated; task list rewritten.`,
  );
}

function main(argv: string[]): void {
  const [command, ...rest] = argv;

  if (command === "render") writeTaskList(loadRegister().rows);
  else if (command === "set") set(rest);
  else usage();
}

const invoked =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() ===
    fileURLToPath(import.meta.url).toLowerCase();

if (invoked) main(process.argv.slice(2));

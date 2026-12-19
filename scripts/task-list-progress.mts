/**
 * Refreshes the progress table of `docs/linear-task-list.md` from the status of its rows.
 *
 *   bun scripts/task-list-progress.mts
 *
 * The table sits between `<!-- progress:start -->` and `<!-- progress:end -->`. A row is a
 * table line whose first cell is a task ID (0.01, 11.18, Q.51, R.31, G.09); its status is the
 * first word of its fifth cell. `tests/unit/task-list.test.ts` checks the table against the
 * rows, so a status changed without a refresh fails the unit gate.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const FILE = path.join(process.cwd(), "docs", "linear-task-list.md");
const ROW = /^\| (\d{1,2}\.\d{2}|[QRG]\.\d{2}) \|/;
const STATES = ["done", "partial", "open", "blocked"] as const;
const START = "<!-- progress:start -->";
const END = "<!-- progress:end -->";

type State = (typeof STATES)[number];
type Tally = Record<State, number>;

const blank = (): Tally => ({ done: 0, partial: 0, open: 0, blocked: 0 });

const doc = readFileSync(FILE, "utf8").split("\n");
const sections = new Map<string, Tally>();
const problems: string[] = [];
let section = "";

for (const line of doc) {
  const heading = /^## (.+)$/.exec(line);

  if (heading) {
    section = heading[1]!;
    continue;
  }
  const row = ROW.exec(line);

  if (!row) continue;
  const status = (line.split(" | ")[4] ?? "").replace(/ \|$/, "").trim();
  const state = status.split(" · ")[0] as State;

  if (!(STATES as readonly string[]).includes(state)) {
    problems.push(`${row[1]}: "${status}"`);
    continue;
  }
  const tally = sections.get(section) ?? blank();

  tally[state] += 1;
  sections.set(section, tally);
}

if (problems.length) {
  console.error(`A row's status must start with ${STATES.join(", ")}:`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

const line = (name: string, tally: Tally) =>
  `| ${name} | ${STATES.reduce((sum, state) => sum + tally[state], 0)} | ${STATES.map(
    (state) => tally[state],
  ).join(" | ")} |`;

const total = blank();

for (const tally of sections.values())
  for (const state of STATES) total[state] += tally[state];

const table = [
  "| Section | Rows | done | partial | open | blocked |",
  "| --- | ---: | ---: | ---: | ---: | ---: |",
  ...[...sections].map(([name, tally]) => line(name, tally)),
  line("**Total**", total),
];

const text = readFileSync(FILE, "utf8");
const start = text.indexOf(START);
const end = text.indexOf(END);

if (start === -1 || end === -1 || end < start) {
  console.error(`The progress markers are missing from ${FILE}`);
  process.exit(1);
}
const next = `${text.slice(0, start + START.length)}\n${table.join("\n")}\n${text.slice(end)}`;

writeFileSync(FILE, next.replace(/\r\n/g, "\n"));
console.log(table.join("\n"));

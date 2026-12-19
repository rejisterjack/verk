import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * `docs/linear-task-list.md` is the programme's tracker, so it must not drift from its own
 * rules: one row per task, four statuses only, IDs in order, and a progress table that
 * matches the rows. `bun scripts/task-list-progress.mts` rewrites the table.
 */

const doc = readFileSync(
  join(process.cwd(), "docs", "linear-task-list.md"),
  "utf8",
);
const ROW = /^\| (\d{1,2}\.\d{2}|[QRG]\.\d{2}) \|/;
const STATES = ["done", "partial", "open", "blocked"];

const rows = doc.split("\n").flatMap((line) => {
  const match = ROW.exec(line);

  if (!match) return [];
  const status = (line.split(" | ")[4] ?? "").replace(/ \|$/, "").trim();

  return [{ id: match[1]!, status, state: status.split(" · ")[0]! }];
});

/** The expected progress table, from the rows in document order. */
function progressTable(): string[] {
  const sections = new Map<string, Record<string, number>>();

  let section = "";

  for (const line of doc.split("\n")) {
    const heading = /^## (.+)$/.exec(line);

    if (heading) {
      section = heading[1]!;
      continue;
    }
    const id = ROW.exec(line)?.[1];

    if (!id) continue;
    const tally =
      sections.get(section) ?? Object.fromEntries(STATES.map((s) => [s, 0]));
    const state = rows.find((row) => row.id === id)!.state;

    tally[state] = (tally[state] ?? 0) + 1;
    sections.set(section, tally);
  }
  const row = (name: string, tally: Record<string, number>) =>
    `| ${name} | ${STATES.reduce((sum, state) => sum + (tally[state] ?? 0), 0)} | ${STATES.map(
      (state) => tally[state] ?? 0,
    ).join(" | ")} |`;
  const total = Object.fromEntries(STATES.map((state) => [state, 0]));

  for (const tally of sections.values())
    for (const state of STATES) total[state] += tally[state] ?? 0;

  return [...sections]
    .map(([name, tally]) => row(name, tally))
    .concat(row("**Total**", total));
}

describe("the master task list", () => {
  it("has a row for every deliverable of the plan", () => {
    // 541 rows on 2026-12-18; a section lost by accident shows up here.
    expect(rows.length).toBeGreaterThanOrEqual(541);
  });

  it("gives every row one of the four statuses", () => {
    expect(
      rows
        .filter((row) => !STATES.includes(row.state))
        .map((row) => `${row.id}: "${row.status}"`),
    ).toEqual([]);
  });

  it("numbers each list in order, with no ID used twice", () => {
    const lists = new Map<string, number[]>();

    for (const row of rows) {
      const [list, number] = row.id.split(".") as [string, string];

      lists.set(list, [...(lists.get(list) ?? []), Number(number)]);
    }
    const outOfOrder = [...lists].flatMap(([list, numbers]) =>
      numbers
        .map((number, index) =>
          number === index + 1 ? null : `${list}.${number}`,
        )
        .filter((id): id is string => id !== null),
    );

    expect(outOfOrder).toEqual([]);
  });

  it("summarizes its rows truthfully", () => {
    const start = doc.indexOf("<!-- progress:start -->");
    const end = doc.indexOf("<!-- progress:end -->");
    const table = doc
      .slice(start, end)
      .split("\n")
      .filter((line) => line.startsWith("| "))
      .slice(2);

    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(table).toEqual(progressTable());
  });

  it("is reachable from the documentation index", () => {
    const index = readFileSync(
      join(process.cwd(), "docs", "README.md"),
      "utf8",
    );

    expect(index).toContain("(linear-task-list.md)");
  });
});

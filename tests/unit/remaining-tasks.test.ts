import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * `docs/linear-remaining-work.csv` is the register of the remaining work and
 * `docs/linear-remaining-tasks.md` is the task list rendered from it, so the three documents
 * must agree: the tracker (`docs/linear-task-list.md`) names the unresolved rows, the register
 * holds exactly those rows once each, and the task list is what `scripts/remaining-tasks.mts`
 * renders from the register. `bun scripts/remaining-tasks.mts render` rewrites the task list.
 */

import {
  CSV,
  STATES,
  TASKS,
  loadRegister,
  packageOrder,
  prerequisites,
  render,
  serializeCsv,
  toTable,
} from "../../scripts/remaining-tasks.mts";

const read = (file: string) => readFileSync(join(process.cwd(), "docs", file), "utf8");
const register = loadRegister(read("linear-remaining-work.csv"));
const ids = register.rows.map((row) => row.id);

describe("the remaining-work register", () => {
  it("is in its own format, so an edit can only change the cells it names", () => {
    expect(serializeCsv(toTable(register.rows))).toBe(register.text);
  });

  it("uses each tracker id exactly once", () => {
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every row one of the execution states", () => {
    expect(ids.filter((_, index) => !(STATES as readonly string[]).includes(register.rows[index]!.state))).toEqual([]);
  });

  it("has one row for every tracker row that is not done, and no other", () => {
    const row = /^\| (\d{1,2}\.\d{2}|[QRG]\.\d{2}) \|/;
    const unresolved = read("linear-task-list.md")
      .split("\n")
      .flatMap((line) => {
        const match = row.exec(line);

        if (!match) return [];
        const status = (line.split(" | ")[4] ?? "").replace(/ \|$/, "").trim();

        // A row's state is the first word of its status; `done · note` is done.
        return status.split(" · ")[0] === "done" ? [] : [match[1]!];
      });

    expect([...ids].sort()).toEqual(unresolved.sort());
  });

  it("expands prerequisites, including a range and the mark for none", () => {
    expect(prerequisites("D01–D44")).toHaveLength(44);
    expect(prerequisites("D01–D44")[0]).toBe("D01");
    expect(prerequisites("D01–D44").at(-1)).toBe("D44");
    expect(prerequisites("D04 D07")).toEqual(["D04", "D07"]);
    expect(prerequisites("–")).toEqual([]);
  });

  it("orders every package after the packages it depends on", () => {
    const order = packageOrder(register.rows);
    const position = new Map(order.map((id, index) => [id, index]));

    expect(position.size).toBe(new Set(register.rows.map((row) => row.package)).size);
    for (const row of register.rows)
      for (const need of prerequisites(row.prerequisites))
        expect(position.get(need)!, `${row.package} after ${need}`).toBeLessThan(
          position.get(row.package)!,
        );
  });

  it("counts the development, verification and transition rows the plan names", () => {
    const by = (prefix: string) => register.rows.filter((row) => row.package.startsWith(prefix)).length;

    expect(by("D")).toBe(407);
    expect(by("V")).toBe(85);
    expect(by("R")).toBe(3);
  });
});

describe("the execution task list", () => {
  it("is what the script renders from the register", () => {
    expect(render(register.rows)).toBe(readFileSync(TASKS, "utf8"));
  });

  it("marks exactly the implemented rows as done on the list", () => {
    const checked = read("linear-remaining-tasks.md").split("\n").filter((line) => line.startsWith("- [x] **")).length;

    expect(checked).toBe(register.rows.filter((row) => row.state === "Implemented").length);
  });

  it("is reachable from the documentation index", () => {
    expect(read("README.md")).toContain("(linear-remaining-tasks.md)");
    expect(read("README.md")).toContain("(linear-remaining-work.csv)");
  });
});

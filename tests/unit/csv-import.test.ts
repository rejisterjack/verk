import { describe, expect, it } from "vitest";

import { applyMapping, mapEstimate, parseCsv } from "@/lib/import/generic-csv";

describe("generic CSV import", () => {
  it("maps estimate, cycle and start date columns", () => {
    const rows = parseCsv(
      [
        "Title,Estimate,Cycle,Start date,Due date",
        '"Ship it",3,"Cycle 1 · GO gates",2026-12-07,2026-12-18',
        '"No size",bogus,Nope,x,',
      ].join("\n"),
    );
    const { rows: parsed, problems } = applyMapping(rows, {
      title: 0,
      estimate: 1,
      cycle: 2,
      startDate: 3,
      dueDate: 4,
    });

    expect(parsed[0]).toMatchObject({
      title: "Ship it",
      estimate: "THREE",
      cycle: "Cycle 1 · GO gates",
      startDate: "2026-12-07",
      dueDate: "2026-12-18",
    });
    expect(parsed[1]).toMatchObject({
      estimate: "NONE",
      cycle: "Nope",
      startDate: null,
      dueDate: null,
    });
    // Unreadable values never fail the row; they are reported and left empty.
    expect(problems.map((problem) => problem.message)).toEqual([
      'Unreadable start date "x", left empty',
      'Unreadable estimate "bogus", left empty',
    ]);
  });

  it("normalises estimates from numbers, t-shirt sizes and blanks", () => {
    expect(mapEstimate("m")).toBe("M");
    expect(mapEstimate("13")).toBe("THIRTEEN");
    expect(mapEstimate("")).toBe("NONE");
    expect(mapEstimate("-")).toBe("NONE");
    expect(mapEstimate("a lot")).toBe("NONE");
  });

  it("leaves rows without the new columns unchanged", () => {
    const rows = parseCsv('Title,Status\n"Only a title",Todo\n');
    const { rows: parsed, problems } = applyMapping(rows, {
      title: 0,
      status: 1,
    });

    expect(parsed[0]).toMatchObject({
      title: "Only a title",
      status: "TODO",
      estimate: "NONE",
      cycle: null,
      startDate: null,
    });
    expect(problems).toEqual([]);
  });
});

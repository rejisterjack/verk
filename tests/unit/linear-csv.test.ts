import { describe, expect, it } from "vitest";

import { parseLinearCsv, quoteCsvCell } from "@/lib/import/linear-csv";

describe("Linear CSV import", () => {
  it("keeps line breaks, commas and quotes inside a quoted description", () => {
    const csv = [
      "Title,Description,Status",
      '"Fix login","First line,',
      'second line with a ""quote""",Todo',
      "Next,plain,Done",
    ].join("\n");
    const rows = parseLinearCsv(csv);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: "Fix login",
      description: 'First line,\nsecond line with a "quote"',
      status: "TODO",
    });
    expect(rows[1]).toMatchObject({ title: "Next", status: "DONE" });
  });

  it("reads Windows line endings and a byte-order mark", () => {
    const rows = parseLinearCsv("\uFEFFTitle,Priority\r\nOne,Urgent\r\nTwo,Low\r\n");

    expect(rows.map((row) => [row.title, row.priority])).toEqual([
      ["One", "URGENT"],
      ["Two", "LOW"],
    ]);
  });

  it("maps Linear's columns: id, estimate, due date, parent, cycle", () => {
    const rows = parseLinearCsv(
      [
        "ID,Title,Status,Priority,Estimate,Due Date,Parent issue,Cycle Number,Labels,Project,Assignee",
        'ENG-1,Epic,In Progress,2,,2026-12-31,,3,"bug, ui",Web,Ada@Example.com',
        "ENG-2,Child,In Review,Low,5,03/04/2026,ENG-1,,,,",
      ].join("\n"),
    );

    expect(rows[0]).toEqual({
      identifier: "ENG-1",
      title: "Epic",
      description: "",
      status: "IN_PROGRESS",
      stateName: "In Progress",
      priority: "HIGH",
      estimate: "NONE",
      dueDate: "2026-12-31",
      cycle: "3",
      labels: ["bug", "ui"],
      projectName: "Web",
      assigneeEmail: "ada@example.com",
    });
    expect(rows[1]).toMatchObject({
      identifier: "ENG-2",
      status: "IN_PROGRESS",
      // The state's own name is kept as the CSV gives it.
      stateName: "In Review",
      priority: "LOW",
      estimate: "FIVE",
      dueDate: "2026-03-04",
      parentIdentifier: "ENG-1",
    });
    expect(rows[1]!.labels).toBeUndefined();
    expect(rows[1]!.assigneeEmail).toBeUndefined();
  });

  it("maps Duplicate to canceled and an unknown state to backlog", () => {
    const rows = parseLinearCsv("Title,Status\nA,Duplicate\nB,Somewhere\n");

    expect(rows.map((row) => row.status)).toEqual(["CANCELLED", "BACKLOG"]);
  });

  it("drops rows without a title and reports a missing Title column", () => {
    expect(parseLinearCsv("Title,Status\n,Done\nKept,Done\n")).toHaveLength(1);
    expect(() => parseLinearCsv("Name,Status\nA,Done\n")).toThrow(/Title column/);
    expect(parseLinearCsv("Title\n")).toEqual([]);
    expect(parseLinearCsv("")).toEqual([]);
  });

  it("caps a title at 200 characters and leaves an unreadable date empty", () => {
    const rows = parseLinearCsv(`Title,Due Date\n${"x".repeat(300)},soon\n`);

    expect(rows[0]!.title).toHaveLength(200);
    expect(rows[0]!.dueDate).toBeUndefined();
  });
});

describe("quoteCsvCell round trip", () => {
  it("quotes only when needed and never rewrites a value", () => {
    expect(quoteCsvCell("plain")).toBe("plain");
    expect(quoteCsvCell("a,b")).toBe('"a,b"');
    expect(quoteCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(quoteCsvCell("-5 degrees")).toBe("-5 degrees");
    expect(quoteCsvCell(null)).toBe("");
    expect(quoteCsvCell(5)).toBe("5");
  });

  it("survives the parser: line breaks, quotes, leading dashes", () => {
    const title = "-5 degrees, \"cold\"";
    const description = 'line one\nline two, with a comma\nand a "quote"';
    const csv = [
      "Title,Description",
      [title, description].map(quoteCsvCell).join(","),
    ].join("\r\n");
    const [row] = parseLinearCsv(csv);

    expect(row!.title).toBe(title);
    expect(row!.description).toBe(description);
  });
});
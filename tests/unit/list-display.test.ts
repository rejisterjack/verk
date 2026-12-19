import { describe, expect, it } from "vitest";

import {
  type DisplayRow,
  orderForDisplay,
  parseHiddenProperties,
  parseSubGroup,
} from "@/lib/list-display";

const row = (id: string, over: Partial<DisplayRow> = {}): DisplayRow => ({
  id,
  title: id,
  status: "TODO",
  priority: "NONE",
  ...over,
});

describe("list display options", () => {
  it("nests a sub-group under each group", () => {
    const ada = { name: "Ada", email: "ada@example.com" };
    const bo = { name: "Bo", email: "bo@example.com" };
    const { rows, groups } = orderForDisplay(
      [
        row("a", { assignee: ada }),
        row("b", { assignee: bo }),
        row("c", { status: "DONE", assignee: ada }),
      ],
      "status",
      "manual",
      {},
      "assignee",
    );

    expect(groups.map((g) => [g.level, g.by, g.key, g.count])).toEqual([
      [0, "status", "TODO", 2],
      [1, "assignee", "Ada", 1],
      [1, "assignee", "Bo", 1],
      [0, "status", "DONE", 1],
      [1, "assignee", "Ada", 1],
    ]);
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("drops a sub-group that repeats the group, or that has no group", () => {
    expect(parseSubGroup("status", "status")).toBe("none");
    expect(parseSubGroup("assignee", "status")).toBe("assignee");
    expect(parseSubGroup("assignee", "none")).toBe("none");
  });

  it("reads the hidden row properties from the URL, ignoring unknown names", () => {
    expect(parseHiddenProperties("labels,cycle,bogus")).toEqual([
      "labels",
      "cycle",
    ]);
    expect(parseHiddenProperties(["due", "estimate"])).toEqual([
      "due",
      "estimate",
    ]);
    expect(parseHiddenProperties(undefined)).toEqual([]);
  });
});
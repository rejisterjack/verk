import { describe, expect, it } from "vitest";

import {
  estimateValue,
  parseEstimate,
  parsePriority,
  priorityLabel,
  priorityValue,
  withLinearFields,
} from "@/lib/priority";
import {
  bulkIssuePatchSchema,
  createIssueSchema,
  updateIssueSchema,
} from "@/lib/validators";

describe("priority as Linear's integer 0 to 4", () => {
  it("maps stored names to integers and labels", () => {
    expect(
      ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"].map(priorityValue),
    ).toEqual([0, 1, 2, 3, 4]);
    expect(priorityLabel("NONE")).toBe("No priority");
    expect(priorityLabel("URGENT")).toBe("Urgent");
    expect(priorityLabel(undefined)).toBe("No priority");
    expect(priorityValue("bogus")).toBe(0);
  });

  it("accepts the name, the integer, a numeric string or the label", () => {
    expect(parsePriority("HIGH")).toBe("HIGH");
    expect(parsePriority("high")).toBe("HIGH");
    expect(parsePriority(2)).toBe("HIGH");
    expect(parsePriority("2")).toBe("HIGH");
    expect(parsePriority("No priority")).toBe("NONE");
    expect(parsePriority(0)).toBe("NONE");
    expect(parsePriority(5)).toBeNull();
    expect(parsePriority(1.5)).toBeNull();
    expect(parsePriority("nope")).toBeNull();
    expect(parsePriority(undefined)).toBeNull();
  });
});

describe("estimate as a number", () => {
  it("reads the number of a stored estimate; none is null", () => {
    expect(estimateValue("THREE")).toBe(3);
    expect(estimateValue("XL")).toBe(8);
    expect(estimateValue("THIRTEEN")).toBe(13);
    expect(estimateValue("NONE")).toBeNull();
    expect(estimateValue(null)).toBeNull();
  });

  it("accepts a name, a number, a numeric string, or null to clear", () => {
    expect(parseEstimate("THREE")).toBe("THREE");
    expect(parseEstimate("xl")).toBe("XL");
    expect(parseEstimate(3)).toBe("THREE");
    expect(parseEstimate("5")).toBe("FIVE");
    expect(parseEstimate(0)).toBe("NONE");
    expect(parseEstimate(null)).toBe("NONE");
    expect(parseEstimate(7)).toBeUndefined();
    expect(parseEstimate("big")).toBeUndefined();
  });

  it("adds the Linear fields next to the stored ones", () => {
    expect(withLinearFields({ id: "i1", priority: "HIGH", estimate: "FIVE" }))
      .toEqual({
        id: "i1",
        priority: "HIGH",
        estimate: "FIVE",
        priorityValue: 2,
        priorityLabel: "High",
        estimateValue: 5,
        // No status on the input, so the issue reads as backlog.
        stateType: "backlog",
      });
  });
});

describe("issue write schemas take either vocabulary", () => {
  it("normalises on create and update", () => {
    expect(createIssueSchema.parse({ title: "x", priority: 1 }).priority).toBe(
      "URGENT",
    );
    expect(
      createIssueSchema.parse({ title: "x", priority: "Low", estimate: 8 }),
    ).toMatchObject({ priority: "LOW", estimate: "EIGHT" });
    expect(updateIssueSchema.parse({ priority: "0" }).priority).toBe("NONE");
    expect(updateIssueSchema.parse({ estimate: null }).estimate).toBe("NONE");
    expect(bulkIssuePatchSchema.parse({ priority: 3 }).priority).toBe(
      "MEDIUM",
    );
  });

  it("still rejects values nobody offers", () => {
    expect(() => createIssueSchema.parse({ title: "x", priority: 9 })).toThrow();
    expect(() => updateIssueSchema.parse({ estimate: 7 })).toThrow();
    expect(() => updateIssueSchema.parse({ priority: "Critical" })).toThrow();
  });

  it("keeps leaving fields out alone", () => {
    expect(updateIssueSchema.parse({ title: "t" }).priority).toBeUndefined();
  });
});

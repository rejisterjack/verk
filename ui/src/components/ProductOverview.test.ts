import { expect, it } from "vitest";
import { releaseReadiness } from "./ProductOverview";

const candidate = {
  id: "one",
  name: "Beta",
  total: 5,
  unfinished: 0,
  verified: 5,
  failed: 0,
  exceptions: 0,
  targetDate: null,
  partial: false,
  holdCount: 0,
  holds: [],
};

it("requires approved evidence on every completed task before release review", () => {
  expect(releaseReadiness(candidate).tone).toBe("success");
  for (const incomplete of [
    { total: 0 },
    { unfinished: 1 },
    { verified: 4 },
    { failed: 1 },
    { exceptions: 1 },
    { partial: true },
    { holdCount: 1 },
  ]) {
    expect(releaseReadiness({ ...candidate, ...incomplete }).tone).not.toBe("success");
  }
});

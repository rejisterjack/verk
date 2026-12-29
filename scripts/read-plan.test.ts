import { expect, test } from "bun:test";
import { readPlan, checkLinks } from "./read-plan.mts";
import plan from "../docs/status/implementation-plan.json";
import audit from "../docs/status/project-status.json";
import coverage from "../docs/status/audit-coverage.json";
import scope from "../docs/status/audit-scope.json";
import ledger from "../docs/status/parity-ledger.json";

test("current graph and historical links have complete coverage", () => {
  const tasks = readPlan(plan);
  expect(tasks.length).toBe(136);
  expect(tasks.every(t => t.status === undefined)).toBe(true);
  const validate = (rows: typeof plan) => checkLinks(rows, audit, coverage,
    Object.keys(scope.inferredGaps), ledger.rows.flatMap(row => row.taskIds));
  validate(plan);
  expect(() => validate(plan.filter(t => t.id !== "T010"))).toThrow("Unplanned feature");
  expect(() => validate(plan.map(t => t.id === "T010" ? {...t, source_feature:"F187 stale"} : t))).toThrow("stale");
});

test("legacy readers keep state while imported arrays cannot assert completion", () => {
  const tasks = [{id: "FND-001", phase: 1, dependsOn: [], status: "Completed"}];
  expect(readPlan({schemaVersion:1, tasks})).toEqual(tasks);
  expect(() => readPlan([{...plan[0],status:"Completed"}])).toThrow();
  expect(() => readPlan([plan[0],plan[0]])).toThrow("duplicate");
  expect(() => readPlan([{...plan[0], depends_on:["T002"]}, plan[1]])).toThrow("forward");
  expect(() => readPlan([{...plan[0],files:[{action:"modify",path:"../bad"}]}])).toThrow();
});

test("mobile requires a separate scope decision and has no completion credit", () => {
  expect(scope.mobile.included).toBe(false);
  expect(scope.mobile.decision).toBe("accepted_gap");
  expect(scope.mobile.reopeningRequirements).toEqual([
    "approved transport", "touch", "share", "push", "camera", "background sync",
  ]);
});

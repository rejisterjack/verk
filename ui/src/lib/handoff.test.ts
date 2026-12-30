import { expect, it } from "vitest";
import { acceptanceItems, defaultIntent, handoffGuard, taskPrompt, type Brief } from "./handoff";
import type { Issue, Team } from "./api";

const team = { id: "team" } as Team;
const issue = { id: "task", identifier: "WEB-1", revision: 6 } as Issue;
const state = { contextHash: "a".repeat(64), revision: 6, blocked: false };
const coverage = {
  required: 1, requiredMissing: 0, included: 1, considered: 1, omitted: 0,
  partial: 0, gaps: [], queryLimits: [], blockers: 0, byType: {},
};
const brief: Brief = { ...state, markdown: "", tokenEstimate: 100, manifest: { items: [], coverage } };

it("requires current snapshot, issue and required sources for implementation", () => {
  expect(handoffGuard(brief, state, issue)).toBe("ready");
  expect(handoffGuard(brief, undefined, issue)).toBe("changed");
  expect(handoffGuard(brief, { ...state, revision: 7 }, issue)).toBe("changed");
  expect(handoffGuard(brief, { ...state, contextHash: "b".repeat(64) }, issue)).toBe("changed");
  expect(handoffGuard(brief, state, { ...issue, revision: 5 })).toBe("changed");
  expect(handoffGuard({ ...brief, manifest: { items: [] } }, state, issue)).toBe("incomplete");
  expect(handoffGuard({ ...brief, manifest: { items: [], coverage: { ...coverage, requiredMissing: 1 } } }, state, issue)).toBe("incomplete");
});

it("never authorizes implementation on either side of a blocker change", () => {
  expect(handoffGuard({ ...brief, blocked: true }, state, issue)).toBe("blocked");
  expect(handoffGuard(brief, { ...state, blocked: true }, issue)).toBe("blocked");
  for (const mode of ["review", "research"] as const) {
    const prompt = taskPrompt(team, issue, "Codex", brief, mode);
    expect(prompt).toContain("Read-only research");
    expect(prompt).not.toMatch(/Implement|claim_issue|submit_result/);
  }
});

it("preserves the exact guard while resuming previous attempts", () => {
  const prompt = taskPrompt(team, issue, "Codex", brief, "resume");
  expect(prompt).toContain("get_acceptance_policy");
  expect(prompt).toContain(`expectedRevision 6, expectedContextHash "${state.contextHash}"`);
});

it("keeps verification read-only and extracts acceptance lists", () => {
  expect(defaultIntent("Verify restore on another Mac")).toBe("verify");
  expect(defaultIntent("Implement restore")).toBe("implement");
  const prompt = taskPrompt(team, issue, "Codex", brief, "verify");
  expect(prompt).toMatch(/^Verify WEB-1/);
  expect(prompt).toContain("unavailable devices");
  expect(prompt).toContain("excluded from source coverage");
  expect(prompt).not.toMatch(/claim_issue|submit_result|Implement/);
  expect(acceptanceItems("## Acceptance criteria\n- Restore\n1. Reopen\n- [x] Done\n\n## Notes\n- Ignore\n- [ ] Keep")).toEqual(["Restore", "Reopen", "Keep"]);
  expect(acceptanceItems("Acceptance:\n* Test A\n2) Test B")).toEqual(["Test A", "Test B"]);
});

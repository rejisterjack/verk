import { type QueryClient } from "@tanstack/react-query";
import { apiFetch } from "./api";

export type AgentClaim = {
  claimId: string;
  issueId: string;
  identifier: string;
  title: string;
  agentUserId: string;
  agentName: string;
  leaseExpiresAt: string;
  claimedAt: string;
  note: string;
  contextChanged: boolean;
  contextChangeReason?: string;
  issueRevision: number;
  currentRevision: number;
  blocked: boolean;
  overrideReason: string;
};

type CheckStatus = "passed" | "failed" | "skipped" | "unverified";
export type Usage = {
  inputTokens: number | null;
  outputTokens: number | null;
  costMicros: number | null;
};
export type AgentResult = Usage & {
  id: string;
  issueId: string;
  identifier: string;
  title: string;
  agentUserId: string;
  agentName: string;
  summary: string;
  resultUrl: string;
  branch: string;
  commit: string;
  tests: string;
  risks: string;
  submittedAt: string;
  status: "pending" | "accepted" | "changes_requested" | "completed";
  reviewNote: string;
  reviewedAt: string | null;
  reviewerName: string | null;
  canReview: boolean;
  stale: boolean;
  contextChanged: boolean;
  contextChangeReason?: string;
  workKind: "code" | "non_code";
  testStatus: CheckStatus;
  typecheckStatus: CheckStatus;
  docsStatus: CheckStatus;
  gateFailures: string[];
  canOverride: boolean;
  overrideReason: string;
  commitVerified?: boolean;
  ciStatus: "passed" | "failed" | "pending" | "unverified";
  ciProvider: string;
  ciCheckedAt: string | null;
};

export function failedChecks(result: AgentResult) {
  return [result.ciStatus, result.testStatus, result.typecheckStatus, result.docsStatus].includes("failed");
}

export function changedRequirements(result: AgentResult) {
  return result.stale || result.contextChanged;
}

export function usageSummary(usage: Usage) {
  const { inputTokens, outputTokens, costMicros } = usage;
  return [
    inputTokens != null && inputTokens.toLocaleString() + " input tokens",
    outputTokens != null && outputTokens.toLocaleString() + " output tokens",
    costMicros != null && (costMicros / 1_000_000).toLocaleString(undefined, {
      style: "currency", currency: "USD", maximumFractionDigits: 6,
    }),
  ].filter(Boolean).join(" · ");
}

export const resultStatus = {
  pending: "Needs review",
  accepted: "Accepted",
  changes_requested: "Changes requested",
  completed: "Completed by agent",
};

export const agentResultsQuery = (teamId: string, issueId?: string) => ({
  queryKey: ["agent-results", teamId, issueId],
  queryFn: () =>
    apiFetch<{ results: AgentResult[] }>(
      `/api/teams/${teamId}/agent/results${issueId ? "?issueId=" + encodeURIComponent(issueId) : ""}`,
    ),
  refetchInterval: 30_000,
});

export function invalidateAgentWork(qc: QueryClient, teamId: string) {
  for (const key of ["today", "work-states", "agent-context-state", "agent-results", "agent-claims", "issues", "issue-detail", "activity", "my-issues"]) {
    void qc.invalidateQueries({ queryKey: [key, teamId] });
  }
}

export function resultLink(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && !url.search ? url : null;
  } catch {
    return null;
  }
}

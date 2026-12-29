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
};

export type AgentResult = {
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
};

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
  for (const key of ["today", "agent-results", "agent-claims", "issues", "issue-detail", "activity", "my-issues"]) {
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

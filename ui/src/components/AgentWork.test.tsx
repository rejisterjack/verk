import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import type { Team } from "../lib/api";
import { type AgentResult, resultLink } from "../lib/agentResults";
import { AgentResultCard, ReviewRow } from "./AgentWork";

const team: Team = {
  id: "team", name: "Delivery", slug: "delivery", key: "WEB", role: "OWNER", workspaceId: "space",
  triageEnabled: false, cyclesEnabled: false, estimateScale: "NONE",
};
const submission: AgentResult = {
  id: "result", issueId: "task", identifier: "WEB-1", title: "Retry deliveries", agentUserId: "owner",
  agentName: "Worker", summary: "Added tests", resultUrl: "https://example.test/pull/1",
  branch: "feature", commit: "a12b456", tests: "12 passed", risks: "Retry cap",
  submittedAt: "2026-12-29T08:00:00Z", status: "pending", reviewNote: "", reviewedAt: null,
  reviewerName: null, canReview: true, stale: false, contextChanged: false,
  canOverride: false, overrideReason: "", gateFailures: [], workKind: "code",
  testStatus: "passed", typecheckStatus: "passed", docsStatus: "unverified",
  ciStatus: "unverified", ciProvider: "", ciCheckedAt: null,
  inputTokens: null, outputTokens: null, costMicros: null,
};

function resultView(result: AgentResult) {
  const client = new QueryClient();
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AgentResultCard team={team} result={result} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

it("keeps evidence available for stale work and prevents acceptance", () => {
  render(resultView({ ...submission, stale: true }));
  expect(screen.getByRole("link", { name: /View result/ })).toHaveAttribute("href", submission.resultUrl);
  expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "   " } });
  expect(screen.getByRole("button", { name: "Send feedback" })).toBeDisabled();
});

it("keeps a review draft attached to one submission only", () => {
  const view = render(resultView(submission));
  fireEvent.click(screen.getByRole("button", { name: "Accept" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Approved" } });
  view.rerender(resultView({ ...submission, id: "replacement" }));
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Accept and mark done" })).not.toBeInTheDocument();
});

it("leaves review actions unavailable to non-reviewers", () => {
  render(resultView({ ...submission, canReview: false }));
  expect(screen.getByText(submission.summary)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Request changes" })).not.toBeInTheDocument();
});

it("rejects insecure or credential-bearing legacy evidence links", () => {
  for (const url of [
    "javascript:alert(1)", "/untrusted", "http://example.test/diff", "https://user:pass@example.test",
    "https://example.test/diff?key=private",
  ]) expect(resultLink(url)).toBeNull();
});

it("shows failed checks, protects stale work and requires a reason for exceptions", () => {
  const flagged = {
    ...submission, ciStatus: "failed" as const, ciProvider: "github",
    gateFailures: ["Resolve a failing build"], canOverride: true,
  };
  const view = render(resultView(flagged));
  expect(screen.getByText("CI failed")).toBeVisible();
  expect(screen.getByText("Resolve a failing build")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Review exception" }));
  const confirm = screen.getByRole("button", { name: "Override and mark done" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/safe to override/), { target: { value: "Verified independently" } });
  expect(confirm).toBeEnabled();
  view.rerender(resultView({ ...flagged, contextChanged: true }));
  expect(screen.queryByRole("button", { name: "Override and mark done" })).not.toBeInTheDocument();
  expect(screen.getByText(/Requirements changed/)).toBeVisible();
});

it("distinguishes missing evidence from zero cost", () => {
  render(resultView({ ...submission, costMicros: 0, inputTokens: 201 }));
  expect(screen.getByText(/201 input tokens/)).toHaveTextContent("0.00");
  expect(screen.getByText("CI unverified")).toBeVisible();
});

it("loads the evidence on demand and retains a collapsed reviewer's draft", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ReviewRow team={team} result={{ ...submission, commitVerified: true }} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const toggle = screen.getByRole("button", { name: "Review evidence for WEB-1" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Commit verified")).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByText("Commit verified")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Retry redeliveries" } });
  fireEvent.click(toggle);
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByRole("textbox")).toHaveValue("Retry redeliveries");
});

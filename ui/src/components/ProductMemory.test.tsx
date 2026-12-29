import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import type { Team } from "../lib/api";
import { ProductMemory } from "./ProductMemory";

const team: Team = {
  id: "team", name: "Delivery", slug: "delivery", key: "WEB", role: "OWNER", workspaceId: "space",
  triageEnabled: false, cyclesEnabled: false, estimateScale: "NONE",
};

function showMemory(decisions: object[], sessions: object[]) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(["memory", team.id, undefined], { decisions, sessions, plans: [] });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ProductMemory team={team} onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

it("finds overlapping guidance by component and review status", () => {
  const decision = {
    id: "current", component: "Billing", topic: "Event ID", identifier: "WEB-1", issueId: "id",
    createdAt: 1000, status: "accepted", critical: true, statement: "Use the delivery ID",
  };
  showMemory([
    decision,
    { ...decision, id: "conflict", topic: "Approvals", statement: "Require approval", conflicting: true },
    { ...decision, id: "stale", topic: "Monitoring", component: "Search", stale: true, statement: "Expired" },
  ], []);
  expect(screen.getByText(/2 need review · 1 stale · 2 critical/)).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: /Only proposals/ }));
  expect(screen.queryByText("Use the delivery ID")).not.toBeInTheDocument();
  expect(screen.getByText("Expired")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: /component/ }), { target: { value: "BILL" } });
  expect(screen.queryByText("Expired")).not.toBeInTheDocument();
  expect(screen.getByText("Require approval")).toBeVisible();
  expect(screen.getByText(/Another proposal or decision differs/)).toBeVisible();
});

it("shows interrupted work without implying a submission or offering a decision from it", () => {
  showMemory([], [{
    sessionId: "expired", state: "expired", agentName: "Assistant", createdAt: 1000, number: 1,
    resultId: null, issueId: "id", title: "Handle retries", summary: "Writing tests",
    progress: ["Added a regression case"], inputTokens: null, outputTokens: null, costMicros: null,
  }]);
  fireEvent.click(screen.getByRole("button", { name: "Sessions" }));
  expect(screen.getByText(/Lease expired/)).toBeVisible();
  expect(screen.getByText("Added a regression case")).toBeVisible();
  expect(screen.getByText("Writing tests")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Draft decision" })).not.toBeInTheDocument();
  expect(screen.queryByText("Reported usage")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Handle retries/ })).toHaveAttribute("href", "/t/delivery/issues?issue=id");
});

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { useReportError, useToast } from "./Toast";
import { Button, LoadError } from "./UI";

type Proposal = {
  id: string;
  status: string;
  issue: { identifier: string; title: string; revision: number };
  payload: Record<string, unknown>;
  reason: string | null;
  baseRevision: number;
};

export function ProposalReview({ team }: { team: Team }) {
  const [filter, setFilter] = useState("PENDING");
  const [notice, setNotice] = useState("");
  const admin = ["OWNER", "ADMIN"].includes(team.role);
  const client = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const root = `/api/teams/${team.id}/proposals`;
  const query = useQuery({
    queryKey: ["proposals", team.id, filter],
    queryFn: () =>
      apiFetch<{ proposals: Proposal[] }>(`${root}?status=${filter}`),
    refetchOnWindowFocus: true,
  });
  const review = useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string;
      decision: "APPROVED" | "REJECTED";
    }) =>
      apiFetch<{ status: string }>(`${root}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ decision }),
      }),
    onSuccess: ({ status }) => {
      if (status === "FAILED") {
        setNotice(
          "The update could not be applied. Check the current issue and submit a new proposal.",
        );
      } else {
        setNotice("");
        toast({
          title: status === "APPLIED" ? "Issue updated" : "Proposal rejected",
          tone: "success",
        });
      }
    },
    onError: reportError,
    onSettled: async () => {
      await Promise.all(
        ["proposals", "issues", "issue", "claim-issues"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });

  return (
    <section
      className="rounded-lg border border-separator bg-background p-4"
      aria-label="Issue proposals"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-foreground">
          Issue proposals
        </h2>
        <select
          className="rounded-md border border-separator bg-field-background px-2 py-1 text-[12px] text-foreground"
          aria-label="Proposal status"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        >
          <option value="PENDING">Pending review</option>
          <option value="APPLIED">Applied</option>
          <option value="REJECTED">Rejected</option>
          <option value="FAILED">Failed</option>
          <option value="APPROVED">Approved</option>
        </select>
      </div>
      {notice && (
        <p role="alert" className="mt-2 text-[12px] text-danger">
          {notice}
        </p>
      )}
      {query.isError && <LoadError query={query} />}
      {query.isPending && (
        <p role="status" className="text-[12px] text-muted">
          Loading proposals...
        </p>
      )}
      {query.data?.proposals.length === 0 && (
        <p className="mt-2 text-[12px] text-muted">
          No proposals with this status.
        </p>
      )}
      {query.data?.proposals.map((proposal) => {
        const { issue, baseRevision, payload, id } = proposal;
        const stale = issue.revision !== baseRevision;
        const fields = { ...payload };
        delete fields.issueId;
        delete fields.baseRevision;
        const changes =
          payload.changes && typeof payload.changes === "object"
            ? payload.changes
            : fields;
        return (
          <article
            key={id}
            className="mt-3 space-y-2 border-t border-separator pt-3 text-[12px]"
          >
            <h3 className="break-words font-medium text-foreground">
              {issue.identifier} {issue.title}
            </h3>
            {proposal.reason && (
              <p className="break-words text-muted">{proposal.reason}</p>
            )}
            <dl className="space-y-1 rounded-md bg-surface p-2">
              {Object.entries(changes).map(([field, value]) => (
                <div key={field} className="flex flex-wrap gap-x-3">
                  <dt className="w-28 font-medium text-muted">{field}</dt>
                  <dd className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">
                    {typeof value === "string" && value
                      ? value
                      : JSON.stringify(value)}
                  </dd>
                </div>
              ))}
            </dl>
            {proposal.status === "PENDING" && stale && (
              <p className="text-warning">
                The issue changed since revision {baseRevision}. Request a new
                proposal.
              </p>
            )}
            {proposal.status === "FAILED" && (
              <p className="text-danger">
                Update failed. Check the issue before proposing changes again.
              </p>
            )}
            {proposal.status === "PENDING" && admin && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={stale || review.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Apply these changes to ${issue.identifier} at revision ${baseRevision}?`,
                      )
                    )
                      review.mutate({ id, decision: "APPROVED" });
                  }}
                >
                  Approve and apply
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={review.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Reject the proposal for ${issue.identifier}?`,
                      )
                    )
                      review.mutate({ id, decision: "REJECTED" });
                  }}
                >
                  Reject proposal
                </Button>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}

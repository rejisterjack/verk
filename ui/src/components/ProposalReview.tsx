import { Dialog } from "./Dialog";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { useReportError, useToast } from "./Toast";
import { Button, LoadError } from "./UI";

type Proposal = {
  id: string;
  status: string;
  own?: boolean;
  canApprove?: boolean;
  target?: { identifier: string; title: string; revision: number };
  issue?: { identifier: string; title: string; revision: number };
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
    queryFn: () => apiFetch<{ proposals: Proposal[] }>(`${root}?status=${filter}`),
    refetchOnWindowFocus: true,
  });
  const review = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "APPROVED" | "REJECTED" }) =>
      apiFetch<{ status: string }>(`${root}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ decision }),
      }),
    onSuccess: ({ status }) => {
      if (status === "FAILED") {
        setNotice("The update could not be applied. Check the current record and submit a new proposal.");
      } else {
        setNotice("");
        toast({
          title: status === "APPLIED" ? "Changes applied" : "Proposal rejected",
          tone: "success",
        });
      }
    },
    onError: reportError,
    onSettled: async () => {
      await Promise.all(
        ["proposals", "issues", "issue", "claim-issues", "projects", "documents", "issue-detail"].map(
          (key) => client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });

  return (
    <section className="rounded-lg border border-separator bg-background p-4" aria-label="Change proposals">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-foreground">Change proposals</h2>
        <NewProposal team={team} submitted={() => setFilter("PENDING")} />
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
        <p className="mt-2 text-[12px] text-muted">No proposals with this status.</p>
      )}
      {query.data?.proposals.map((proposal) => {
        const { baseRevision, payload, id } = proposal;
        const issue = proposal.issue ?? proposal.target;
        if (!issue) return null;
        const stale = issue.revision !== baseRevision;
        const fields = { ...payload };
        delete fields.issueId;
        delete fields.baseRevision;
        const changes = payload.changes && typeof payload.changes === "object" ? payload.changes : fields;
        return (
          <article key={id} className="mt-3 space-y-2 border-t border-separator pt-3 text-[12px]">
            <h3 className="break-words font-medium text-foreground">
              {issue.identifier} {issue.title}
            </h3>
            {proposal.reason && <p className="break-words text-muted">{proposal.reason}</p>}
            <dl className="space-y-1 rounded-md bg-surface p-2">
              {Object.entries(changes).map(([field, value]) => (
                <div key={field} className="flex flex-wrap gap-x-3">
                  <dt className="w-28 font-medium text-muted">{field}</dt>
                  <dd className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">
                    {typeof value === "string" && value ? value : JSON.stringify(value)}
                  </dd>
                </div>
              ))}
            </dl>
            {proposal.status === "PENDING" && stale && (
              <p className="text-warning">
                The record changed since revision {baseRevision}. Request a new proposal.
              </p>
            )}
            {proposal.status === "FAILED" && (
              <p className="text-danger">Update failed. Check the record before proposing changes again.</p>
            )}
            {proposal.status === "PENDING" && !(proposal.canApprove ?? !proposal.own) && (
              <p className="text-muted">Another administrator must approve your proposal.</p>
            )}
            {proposal.status === "PENDING" && admin && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!(proposal.canApprove ?? !proposal.own) || stale || review.isPending}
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
                    if (window.confirm(`Reject the proposal for ${issue.identifier}?`))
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

type Subject = {
  id: string;
  revision: number;
  title?: string;
  name?: string;
  body?: string;
  summary?: string;
  description?: string;
  identifier?: string;
};
function NewProposal({ team, submitted }: { team: Team; submitted: () => void }) {
  const [open, setOpen] = useState(false);
  const [type, select] = useState("issue");
  const [target, choose] = useState<Subject | null>(null);
  const [query, search] = useState("");
  const client = useQueryClient();
  const report = useReportError();
  const root = "/api/teams/" + team.id + "/";
  const path = type + "s";
  const resource = useQuery({
    queryKey: ["proposal-targets", team.id, path, query],
    enabled: open,
    queryFn: () =>
      apiFetch<Record<string, Subject[]>>(
        root + path + (type === "issue" ? "?limit=40&search=" + encodeURIComponent(query) : ""),
      ),
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: (body: unknown) =>
      apiFetch(root + "proposals", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => {
      setOpen(false);
      choose(null);
      search("");
      submitted();
      void client.invalidateQueries({ queryKey: ["proposals", team.id] });
    },
    onError: report,
  });
  const name = type === "project" ? "name" : "title";
  const text = type === "issue" ? "description" : type === "project" ? "summary" : "body";
  const field = "mt-1 block w-full rounded-md border border-separator bg-surface p-2";
  return (
    <>
      <Button size="xs" onClick={() => setOpen(true)}>
        Propose change
      </Button>
      {open && (
        <Dialog title="Propose a change" onClose={() => setOpen(false)}>
          <form
            className="space-y-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (!target) return;
              const data = new FormData(e.currentTarget);
              const changes = Object.fromEntries(
                [name, text]
                  .filter((key) => data.get(key) !== target[key as keyof Subject])
                  .map((key) => [key, data.get(key)]),
              );
              if (!Object.keys(changes).length) {
                report(new Error("Change at least one field."));
                return;
              }
              save.mutate({
                kind: type + ".update",
                baseRevision: target.revision,
                reason: data.get("reason"),
                payload: { [type + "Id"]: target.id, changes },
              });
            }}
          >
            <label className="block">
              Type
              <select
                className={field}
                value={type}
                onChange={(e) => {
                  select(e.target.value);
                  choose(null);
                  search("");
                }}
              >
                <option value="issue">Issue</option>
                <option value="document">Document</option>
                <option value="project">Project</option>
              </select>
            </label>
            {type === "issue" && (
              <input
                className={field}
                placeholder="Search by issue key or title"
                aria-label="Find issue"
                value={query}
                onChange={(e) => {
                  search(e.target.value);
                  choose(null);
                }}
              />
            )}
            {resource.isError ? (
              <LoadError query={resource} />
            ) : (
              <label className="block">
                Target
                <select
                  required
                  className={field}
                  value={target?.id ?? ""}
                  onChange={(e) =>
                    choose(resource.data?.[path]?.find((row) => row.id === e.target.value) ?? null)
                  }
                >
                  <option value="" disabled>
                    Choose a record
                  </option>
                  {resource.data?.[path]?.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.identifier} {row.title ?? row.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {target && (
              <div key={target.id} className="space-y-3">
                <p className="text-xs text-muted">
                  Based on revision {target.revision}. A different administrator must approve the change.
                </p>
                <label className="block capitalize">
                  {name}
                  <input className={field} name={name} required defaultValue={target[name]} />
                </label>
                <label className="block capitalize">
                  {text}
                  <textarea className={field} rows={6} name={text} defaultValue={target[text]} />
                </label>
                <label className="block">
                  Reason
                  <input className={field} name="reason" required maxLength={1000} />
                </label>
                <Button type="submit" variant="primary" loading={save.isPending}>
                  Submit for review
                </Button>
              </div>
            )}
          </form>
        </Dialog>
      )}
    </>
  );
}
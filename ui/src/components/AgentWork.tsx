import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team, userMessage } from "../lib/api";
import {
  type AgentClaim,
  type AgentResult,
  invalidateAgentWork,
  resultLink,
  resultStatus,
} from "../lib/agentResults";
import { locale } from "../lib/localization";
import { IconExternal } from "./Icons";
import { useReportError, useToast } from "./Toast";
import { Badge, Button, formatRelativeTime } from "./UI";

export function IssueLink({ team, issue }: { team: Team; issue: { identifier: string; title: string } }) {
  return (
    <Link
      className="min-w-0 font-medium text-foreground hover:text-accent hover:underline [overflow-wrap:anywhere]"
      to={`/t/${team.slug}/issues?issue=${encodeURIComponent(issue.identifier)}`}
    >
      <span className="mr-2 font-mono text-[12px] text-muted">{issue.identifier}</span>
      {issue.title}
    </Link>
  );
}

export function ClaimRow({ team, claim, actions }: { team: Team; claim: AgentClaim; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0 text-[13px] [overflow-wrap:anywhere]">
        <IssueLink team={team} issue={claim} />
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
          <span className="font-medium text-accent">{claim.agentName}</span>
          <span>· {team.name}</span>
          <time dateTime={claim.leaseExpiresAt} title={new Date(claim.leaseExpiresAt).toLocaleString(locale)}>
            · Expires {formatRelativeTime(claim.leaseExpiresAt)}
          </time>
        </div>
        {claim.note && <p className="mt-1 whitespace-pre-wrap text-[12px]">{claim.note}</p>}
      </div>
      {actions}
    </div>
  );
}

function Evidence({ result }: { result: AgentResult }) {
  const url = resultLink(result.resultUrl);
  const reportError = useReportError();
  const rows = [
    ["Branch", result.branch],
    ["Commit", result.commit],
    ["Tests", result.tests],
    ["Risks", result.risks],
  ];
  return (
    <div className="space-y-2 text-[12px]">
      <p className="text-muted">
        {result.status === "pending"
          ? "Reported by the agent. Check the changes and test results before accepting."
          : "Evidence reported by the agent at submission."}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div className="contents" key={label}>
            <dt className="font-medium text-muted">{label}</dt>
            <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {value || "Not provided"}
            </dd>
          </div>
        ))}
      </dl>
      {url && (
        <a
          className="inline-flex items-center gap-1 text-accent underline [overflow-wrap:anywhere]"
          href={url.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(event) => {
            if ("__TAURI_INTERNALS__" in window) {
              event.preventDefault();
              void invokeTauri("open_external_link", { url: url.href }).catch(reportError);
            }
          }}
        >
          View result on {url.hostname} <IconExternal size={12} />
        </a>
      )}
      {!url && result.resultUrl && <p className="text-warning">This result link is unavailable.</p>}
    </div>
  );
}

type ReviewDecision = "accept" | "request_changes";

function ReviewActions({ team, result }: { team: Team; result: AgentResult }) {
  const [note, setNote] = useState("");
  const [action, setAction] = useState<ReviewDecision | null>(null);
  const qc = useQueryClient();
  const { toast } = useToast();
  const review = useMutation({
    mutationFn: (decision: ReviewDecision) =>
      apiFetch(`/api/teams/${team.id}/agent/results/${result.id}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, note: note.trim() }),
      }),
    onSuccess: (_, decision) => {
      toast({
        title: decision === "accept" ? `${result.identifier} accepted and marked done` : "Changes requested",
        tone: "success",
      });
    },
    onSettled: () => invalidateAgentWork(qc, team.id),
    onError: () => { /* Preserve the review text and display the error in context. */ },
  });
  if (!result.canReview) return <p className="text-muted">An administrator must review this submission.</p>;
  const accepting = action === "accept";
  return (
    <div className="space-y-2 text-[12px]">
      {result.stale && (
        <p className="text-warning">The issue changed after submission. Request a fresh result before accepting.</p>
      )}
      {!action || (accepting && result.stale) ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" disabled={result.stale} onClick={() => setAction("accept")}>Accept</Button>
          <Button onClick={() => setAction("request_changes")}>Request changes</Button>
        </div>
      ) : (
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          if (!review.isPending && (accepting || note.trim())) review.mutate(action);
        }}>
          <label className="block space-y-1">
            <span className="font-medium">{accepting ? "Review note (optional)" : "What should the agent change?"}</span>
            <textarea
              rows={3}
              maxLength={8192}
              className="block w-full rounded-md border border-separator bg-field-background p-2 text-[13px]"
              required={!accepting}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {review.isError && <p role="alert" className="text-danger">{userMessage(review.error)}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={review.isPending} disabled={!accepting && !note.trim()}>
              {accepting ? "Accept and mark done" : "Send feedback"}
            </Button>
            <Button disabled={review.isPending} onClick={() => { review.reset(); setAction(null); }}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function AgentResultCard({
  team, result, showIssue = true,
}: { team: Team; result: AgentResult; showIssue?: boolean }) {
  const pending = result.status === "pending";
  return (
    <article className="space-y-2.5 rounded-lg border border-separator bg-overlay p-4 text-[13px] [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {showIssue && <IssueLink team={team} issue={result} />}
          <p className="mt-1 text-[12px] text-muted">
            {team.name} · {result.agentName} ·{" "}
            <time dateTime={result.submittedAt} title={new Date(result.submittedAt).toLocaleString(locale)}>
              {formatRelativeTime(result.submittedAt)}
            </time>
          </p>
        </div>
        <Badge tone={pending ? "accent" : result.status === "accepted" ? "success" : result.status === "changes_requested" ? "warning" : "neutral"}>
          {resultStatus[result.status]}
        </Badge>
      </div>
      <p className="whitespace-pre-wrap">{result.summary}</p>
      {pending ? (
        <>
          <Evidence result={result} />
          <ReviewActions key={result.id} team={team} result={result} />
        </>
      ) : (
        <>
          {result.reviewedAt && (
            <div className="rounded-md bg-surface p-2 text-[12px]">
              <p className="text-muted">
                Reviewed by {result.reviewerName || "Team administrator"} · {formatRelativeTime(result.reviewedAt)}
              </p>
              {result.reviewNote && <p className="mt-1 whitespace-pre-wrap">{result.reviewNote}</p>}
            </div>
          )}
          <details className="space-y-2 text-[12px]">
            <summary className="cursor-pointer font-medium text-accent">View evidence</summary>
            <Evidence result={result} />
          </details>
        </>
      )}
    </article>
  );
}

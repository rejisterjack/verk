import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team, userMessage } from "../lib/api";
import {
  type AgentClaim,
  type AgentResult,
  changedRequirements,
  failedChecks,
  invalidateAgentWork,
  usageSummary,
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
        {claim.contextChanged && <p className="mt-1 text-[12px] text-warning">
          {claim.contextChangeReason || "Requirements changed."} Release the claim and read the latest brief before resuming.
        </p>}
        {claim.blocked && <p className="mt-1 text-[12px] text-warning">Blocked by a dependency.</p>}
        {claim.overrideReason && <p className="mt-1 text-[12px]">Claim exception · {claim.overrideReason}</p>}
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
    ["Work", result.workKind === "non_code" ? "Non-code" : "Code"],
    ["Branch", result.branch],
    ["Commit", result.commit],
    ["Tests", [result.testStatus, result.tests].filter(Boolean).join(" · ")],
    ["Type check", result.typecheckStatus],
    ["Documentation", result.docsStatus],
    ["Usage", usageSummary(result)],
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
      <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-2">
        <span className="font-medium">Provider checks</span>
        {result.workKind === "code" &&
          <Badge tone={result.commitVerified ? "success" : "neutral"}>
            {result.commitVerified ? "Commit verified" : "Commit unverified"}
          </Badge>}
        <Badge tone={result.ciStatus === "passed" ? "success" : result.ciStatus === "failed" ? "danger" : "neutral"}>
          CI {result.ciStatus || "unverified"}
        </Badge>
        <span className="text-muted">
          {result.ciProvider || "No matching provider evidence"}
          {result.ciCheckedAt && " · " + new Date(result.ciCheckedAt).toLocaleString(locale)}
        </span>
      </div>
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
  const [exception, setException] = useState("");
  const stale = changedRequirements(result);
  const failures = result.gateFailures ?? [];
  const override = failures.length > 0;
  const preventAcceptance = stale || (override && !result.canOverride);
  const [action, setAction] = useState<ReviewDecision | null>(null);
  const qc = useQueryClient();
  const { toast } = useToast();
  const review = useMutation({
    mutationFn: (decision: ReviewDecision) =>
      apiFetch(`/api/teams/${team.id}/agent/results/${result.id}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, note: note.trim(),
          ...(decision === "accept" && override ? { overrideReason: exception.trim() } : {}),
        }),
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

  const accepting = action === "accept";
  const ready = accepting ? !preventAcceptance && (!override || !!exception.trim()) : !!note.trim();
  return (
    <div className="space-y-2 text-[12px]">
      {override && (
        <div className="rounded-md bg-warning-soft p-2 text-warning-soft-foreground">
          <p className="font-medium">Review requirements unmet</p>
          <ul className="ml-4 list-disc">{failures.map(failure => <li key={failure}>{failure}</li>)}</ul>
        </div>
      )}
      {stale && (
        <p className="text-warning">{result.contextChangeReason || "Requirements changed after submission."} Request a fresh result before accepting.</p>
      )}
      {!result.canReview ? <p className="text-muted">An administrator must review this submission.</p> :
       !action || (accepting && preventAcceptance) ? (
        <div className="flex flex-wrap gap-2">
          <Button variant={override ? "secondary" : "primary"} disabled={preventAcceptance} onClick={() => setAction("accept")}>
            {override && result.canOverride ? "Review exception" : "Accept"}
          </Button>
          <Button onClick={() => setAction("request_changes")}>Request changes</Button>
        </div>
      ) : (
        <form className="space-y-2" onSubmit={(event) => {
          event.preventDefault();
          if (!review.isPending && !review.isSuccess && ready) review.mutate(action);
        }}>
          {accepting && override && (
            <label className="block space-y-1">
              <span className="font-medium">Why is it safe to override these checks?</span>
              <textarea required rows={3} maxLength={1000} value={exception} onChange={e => setException(e.target.value)}
                className="block w-full rounded-md border border-separator bg-field-background p-2 text-[13px]" />
            </label>
          )}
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
            <Button type="submit" variant="primary" loading={review.isPending} disabled={!ready || review.isSuccess}>
              {accepting ? (override ? "Override and mark done" : "Accept and mark done") : "Send feedback"}
            </Button>
            <Button disabled={review.isPending} onClick={() => { review.reset(); setAction(null); setException(""); }}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function ReviewRow({ team, result }: { team: Team; result: AgentResult }) {
  // Mount large evidence blocks on demand and keep unsent feedback when collapsed.
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const stale = changedRequirements(result);
  const failed = failedChecks(result);
  const missing = !!result.gateFailures?.length;
  return (
    <article className="space-y-1.5 py-3 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <IssueLink team={team} issue={result} />
        <span className="text-[12px] text-muted">
          {team.name} · {result.agentName} ·{" "}
          <time dateTime={result.submittedAt} title={new Date(result.submittedAt).toLocaleString(locale)}>
            {formatRelativeTime(result.submittedAt)}
          </time>
        </span>
      </div>
      <p className={expanded ? "whitespace-pre-wrap" : "line-clamp-1"}>{result.summary}</p>
      <div className="flex flex-wrap items-center gap-2">
        {stale && <Badge tone="warning">Requirements changed</Badge>}
        {failed && <Badge tone="danger">Checks failed</Badge>}
        {!stale && !failed && <Badge tone={missing ? "warning" : "accent"}>
          {missing ? "Missing evidence" : "Ready to review"}
        </Badge>}
        <span className="text-[12px] text-muted">{result.workKind === "code"
          ? `Tests ${result.testStatus} · CI ${result.ciStatus}` : "Non-code"}</span>
        <button type="button" aria-expanded={!!expanded} aria-controls={`review-${result.id}`}
          aria-label={`${expanded ? "Hide" : "Review"} evidence for ${result.identifier}`}
          className="ml-auto min-h-7 text-[12px] font-medium text-accent hover:underline"
          onClick={() => setExpanded(!expanded)}>
          {expanded ? "Hide evidence" : "Review evidence"}
        </button>
      </div>
      <div id={`review-${result.id}`} hidden={!expanded} className="space-y-3 border-t border-separator pt-3">
        {expanded !== null && <>
          <Evidence result={result} />
          <ReviewActions key={result.id} team={team} result={result} />
        </>}
      </div>
    </article>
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
      {failedChecks(result) && <Badge tone="danger">Checks failed</Badge>}
      {result.overrideReason && <p className="text-[12px] text-warning">Review exception · {result.overrideReason}</p>}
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

"use client";

import type { previewIssueMove } from "@/lib/services/issue-move";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

type Plan = Awaited<ReturnType<typeof previewIssueMove>>;
const field = "rounded-md border border-separator bg-surface px-2 py-1 text-xs";

export function IssueMove({ teamId, issueId, targets }: {
  teamId: string;
  issueId: string;
  targets: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [target, setTarget] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [failure, setFailure] = useState("");
  const [busy, start] = useTransition();

  function submit(action: "move" | "preview") {
    const destination = target;
    const previous = plan;
    setFailure("");
    start(async () => {
      try {
        const response = await fetch("/api/teams/" + teamId + "/issues/" + issueId + "/move", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            input: { targetTeamId: destination, revision: previous?.revision, acknowledgedPlan: previous?.acknowledgedPlan },
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not move the issue.");
        if (action === "preview") setPlan(data as Plan);
        else {
          router.replace("/t/" + data.teamSlug + "/issues/" + data.number);
          router.refresh();
        }
      } catch (error) {
        setPlan(null);
        setFailure(error instanceof Error ? error.message : "The move did not finish.");
      }
    });
  }

  if (!targets.length) return null;
  return (
    <details className="border-b border-separator bg-background px-4 py-2 text-xs">
      <summary className="w-fit cursor-pointer font-medium">Move to team</summary>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label>Destination{" "}
          <select className={field} disabled={busy} value={target} onChange={event => {
            setTarget(event.target.value);
            setPlan(null);
            setFailure("");
          }}>
            <option value="">Select team</option>
            {targets.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>
        <button type="button" className={field} disabled={!target || busy} onClick={() => submit("preview")}>
          Preview move
        </button>
      </div>
      {plan && <div className="mt-2 space-y-2">
        <p>Destination status {plan.targetState ?? "unavailable"}.</p>
        <p>{plan.visibility === "TEAM"
          ? `Members of ${plan.teamName} will be able to open the issue.`
          : "The issue will stay restricted in the destination team."}</p>
        {!!plan.changes.length && <ul className="list-disc pl-5">
          {plan.changes.map(change => <li key={change}>{change}</li>)}
        </ul>}
        {!!plan.blockers.length && <ul className="list-disc pl-5 text-danger">
          {plan.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}
        </ul>}
        <button type="button" className={field + " font-medium text-accent"}
          disabled={busy || !!plan.blockers.length} onClick={() => submit("move")}>
          Confirm move to {plan.teamName}
        </button>
      </div>}
      {failure && <p role="alert" className="mt-2 text-danger">{failure}</p>}
    </details>
  );
}
